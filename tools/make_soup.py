"""把同轨迹 checkpoint 融合为单一 raw state_dict（预注册 fusion-20261127-001）。

只做：sha 守卫 -> 键校验 -> 可训练张量 0.5/0.5 平均 -> 固定 seed obs 重放重校准 BN -> 写 results/derived/。
不改 eval_tournament.py / audit_replays.py，不改被跟踪的 results/*.json(l)。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import platform
import random
import subprocess
import sys
from datetime import datetime
from pathlib import Path

import numpy as np
import torch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import train_junqi_5070ti as T  # noqa: E402

POST_FIX_ALLOW = {
    "0cf0b9bd1be35a422f1759b25ef3ae3c57e152c9a601c72e42cc11d9741b0a19",
    "fdfdffa558497b60e02d9c3df80cfe5c6c5e810b074608fcd5f0394c111bedaa",
}
BN_BUFFER_SUFFIXES = ("running_mean", "running_var", "num_batches_tracked")


def sha256(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def git(*args: str):
    try:
        return subprocess.run(["git", *args], cwd=str(ROOT), capture_output=True,
                              text=True, timeout=10, check=True).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None


def parse_args():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--inputs", nargs="+", required=True, help="按融合顺序给出 checkpoint 绝对路径")
    ap.add_argument("--weights", nargs="+", type=float, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--manifest", type=Path, required=True)
    ap.add_argument("--run-id", required=True)
    ap.add_argument("--role", default="challenger")
    ap.add_argument("--deny-sha256", nargs="*", default=[])
    ap.add_argument("--expect-post-fix-only", action="store_true")
    ap.add_argument("--expect-keys", type=int, default=154)
    ap.add_argument("--bn-batches", type=int, default=20)
    ap.add_argument("--bn-batch-size", type=int, default=32)
    ap.add_argument("--bn-seed", type=int, default=91000)
    ap.add_argument("--device", choices=("cpu", "cuda"), default="cpu")
    args = ap.parse_args()
    if len(args.inputs) != len(args.weights):
        ap.error("--inputs 与 --weights 数量必须一致")
    if any(w < 0 for w in args.weights) or abs(sum(args.weights) - 1.0) > 1e-9:
        ap.error("--weights 必须非负且和为 1")
    if args.bn_batches <= 0 or args.bn_batch_size <= 0:
        ap.error("BN 批次数与批大小必须为正整数")
    derived = (ROOT / "results" / "derived").resolve()
    for p in (args.out, args.manifest):
        try:
            p.expanduser().resolve().relative_to(derived)
        except ValueError:
            ap.error(f"只允许写入 results/derived/：{p}")
    return args


def collect_obs_batches(anchor, args):
    """用锚点模型 argmax 在固定 seed 下产生 BN 校准 obs；不依赖被拒权重。"""
    random.seed(args.bn_seed)
    np.random.seed(args.bn_seed)
    batches = []
    for _ in range(args.bn_batches):
        obs_rows = []
        while len(obs_rows) < args.bn_batch_size:
            env = T.JunqiSelfPlayEnv(max_steps=240)
            env.reset()
            for _step in range(240):
                seat = env.current_seat
                obs = env.get_obs(seat).copy()
                obs_rows.append(obs)
                obs_t = torch.from_numpy(obs).unsqueeze(0).float()
                mask_t = torch.from_numpy(env.get_action_mask(seat)).unsqueeze(0)
                with torch.no_grad():
                    logits, _ = anchor(obs_t, mask_t)
                action = int(logits.argmax(dim=-1).item())
                _, done, _info = env.step(action)
                if done or len(obs_rows) >= args.bn_batch_size:
                    break
        batches.append(np.stack(obs_rows[:args.bn_batch_size]))
    return batches


def main():
    args = parse_args()
    inputs = [Path(p).expanduser().resolve() for p in args.inputs]
    hashes = [sha256(p) for p in inputs]
    deny = set(args.deny_sha256)
    hit = [str(p) for p, h in zip(inputs, hashes) if h in deny]
    if hit:
        raise SystemExit(f"拒绝融合：输入命中 deny 名单 {hit}")
    if args.expect_post_fix_only and not all(h in POST_FIX_ALLOW for h in hashes):
        raise SystemExit("拒绝融合：--expect-post-fix-only 要求所有输入属于允许的 post-fix 快照")

    states = [torch.load(p, map_location="cpu", weights_only=True) for p in inputs]
    key_sets = [set(s.keys()) for s in states]
    if any(ks != key_sets[0] for ks in key_sets[1:]):
        raise SystemExit("拒绝融合：输入 state_dict 键集合不一致")
    keys = key_sets[0]
    if len(keys) != args.expect_keys:
        raise SystemExit(f"拒绝融合：键数 {len(keys)} != {args.expect_keys}")

    buffer_keys = {k for k in keys if k.endswith(BN_BUFFER_SUFFIXES)}
    train_keys = keys - buffer_keys
    avg = {}
    for k in sorted(train_keys):
        acc = states[0][k].float().clone() * args.weights[0]
        for s, w in zip(states[1:], args.weights[1:]):
            acc += s[k].float() * w
        avg[k] = acc

    device = torch.device(args.device)
    model = T.JunqiActorCritic(hidden_dim=160, num_blocks=8).to(device)
    incompatible = model.load_state_dict(avg, strict=False)
    if set(incompatible.unexpected_keys):
        raise SystemExit(f"拒绝融合：意外键 {sorted(incompatible.unexpected_keys)}")
    missing = set(incompatible.missing_keys)
    # PyTorch 在 strict=False 下只报告未提供的 running_*；num_batches_tracked 会在 BN 前向中重建
    if not missing.issubset(buffer_keys) or not all(
            k.endswith(("running_mean", "running_var")) for k in missing):
        raise SystemExit(f"拒绝融合：缺失键不是预期的 BN running 统计 {sorted(missing)}")

    anchor = T.JunqiActorCritic(hidden_dim=160, num_blocks=8).cpu().eval()
    anchor.load_state_dict(states[0], strict=True)
    batches = collect_obs_batches(anchor, args)
    del anchor

    model.train()
    with torch.no_grad():
        for obs in batches:
            x = torch.from_numpy(obs).float().to(device)
            mask = torch.ones((x.shape[0], T.MAX_ACTIONS), dtype=torch.bool, device=device)
            model(x, mask)
    model.eval()

    out_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
    if set(out_state) != keys:
        raise SystemExit("拒绝融合：输出键集合与输入不一致")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    torch.save(out_state, args.out)

    now = datetime.now().astimezone().isoformat(timespec="seconds")
    rec = {
        "run_id": args.run_id,
        "task_id": "FUSION",
        "role": args.role,
        "phase": "build",
        "timestamp": now,
        "operator": "Claude Code（本机，用户授权）",
        "machine": platform.node(),
        "git_commit": git("rev-parse", "HEAD"),
        "worktree_dirty": None if git("status", "--porcelain") is None else bool(git("status", "--porcelain")),
        "cmdline": [str(Path(p).resolve()) for p in (Path(__file__),)],
        "argv": [str(x) for x in sys.argv],
        "python_version": platform.python_version(),
        "torch_version": torch.__version__,
        "numpy_version": np.__version__,
        "cuda_available": bool(torch.cuda.is_available()),
        "inputs": [
            {"path": str(p), "sha256": h, "weight": w, "size_bytes": p.stat().st_size}
            for p, h, w in zip(inputs, hashes, args.weights)
        ],
        "deny_sha256": sorted(deny),
        "expect_post_fix_only": args.expect_post_fix_only,
        "key_count": len(keys),
        "trainable_key_count": len(train_keys),
        "bn_buffer_key_count": len(buffer_keys),
        "bn_mode": "replay",
        "bn_source": "seeded anchor argmax rollout obs (generated by this script)",
        "bn_generator_sha256": sha256(Path(__file__).resolve()),
        "bn_seed": args.bn_seed,
        "bn_batches": args.bn_batches,
        "bn_batch_size": args.bn_batch_size,
        "bn_device": args.device,
        "output": {"path": str(args.out.resolve()), "sha256": sha256(args.out),
                   "size_bytes": args.out.stat().st_size},
    }
    args.manifest.parent.mkdir(parents=True, exist_ok=True)
    args.manifest.write_text(json.dumps(rec, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"soup written: {args.out}")
    print(f"manifest written: {args.manifest}")
    print(f"output sha256: {rec['output']['sha256']}")


if __name__ == "__main__":
    main()
