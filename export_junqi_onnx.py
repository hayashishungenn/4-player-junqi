"""把已登记的 JunqiActorCritic 检查点导出为 ONNX 并测量 batch=1 单步推理延迟。

目标：GPU 单步推理 <5ms（任务书阶段五验收标准）。
用法：
    python export_junqi_onnx.py --ckpt junqi_best_iter240.pt --out junqi_actor_critic.onnx
--ckpt 必须显式给出，且其 SHA256 必须与 results/derived/summary_300.json 中登记的
meta.checkpoint_sha256 一致；不再默认使用旧的 junqi_rtx5070ti_latest.pt。
输出：ONNX 文件与同目录伴随 manifest（<out>.manifest.json，不入库）。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

import numpy as np
import torch

HERE = Path(__file__).resolve().parent
REGISTRY = HERE / "results" / "derived" / "summary_300.json"
sys.path.insert(0, str(HERE))

import train_junqi_5070ti as T  # noqa: E402


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def registered_sha256(ckpt_path: Path) -> str:
    """只接受登记在 300 局复评汇总中的权重；未登记时拒绝导出。"""
    if not REGISTRY.is_file():
        raise RuntimeError(f"缺少权重登记表 {REGISTRY}，无法确认 checkpoint 已登记")
    meta = json.loads(REGISTRY.read_text(encoding="utf-8")).get("meta", {})
    table = meta.get("checkpoint_sha256", {})
    target = str(ckpt_path.resolve()).lower()
    for key, digest in table.items():
        if str(Path(key).resolve()).lower() == target:
            return digest
    # 兼容从其他工作目录以文件名调用：仅在唯一同名登记时才接受。
    matches = [digest for key, digest in table.items() if Path(key).name == ckpt_path.name]
    if len(matches) == 1:
        return matches[0]
    raise RuntimeError(
        f"checkpoint 未登记或同名登记不唯一: {ckpt_path}；"
        f"请显式指向 {REGISTRY} 中 meta.checkpoint_sha256 记录的权重")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--ckpt", required=True, help="已登记权重路径（默认无，必须显式指定）")
    ap.add_argument("--out", default=str(HERE / "junqi_actor_critic.onnx"),
                    help="ONNX 输出路径（默认脚本目录下 junqi_actor_critic.onnx）")
    args = ap.parse_args()

    ckpt_path = Path(args.ckpt).expanduser().resolve()
    onnx_path = Path(args.out).expanduser().resolve()
    if not ckpt_path.is_file():
        raise SystemExit(f"checkpoint 不存在: {ckpt_path}")
    expected = registered_sha256(ckpt_path)
    actual = sha256_file(ckpt_path)
    if actual.lower() != expected.lower():
        raise SystemExit(f"checkpoint SHA256 不匹配: 登记={expected} 实际={actual}")
    print(f"[ONNX] 已校验登记权重 {ckpt_path} sha256={actual}")

    model = T.JunqiActorCritic(hidden_dim=160, num_blocks=8).cuda().eval()
    model.load_state_dict(torch.load(ckpt_path, map_location="cuda:0", weights_only=True))

    dummy_obs = torch.zeros(1, 60, 17, 17, device="cuda")
    dummy_mask = torch.ones(1, T.MAX_ACTIONS, dtype=torch.bool, device="cuda")

    torch.onnx.export(
        model, (dummy_obs, dummy_mask), str(onnx_path),
        input_names=["obs", "action_mask"], output_names=["logits", "value"],
        opset_version=17, dynamo=False,
    )
    print(f"[ONNX] 已导出 {onnx_path}")

    # 伴随 manifest：把权重身份与导出产物绑定，便于复核。
    manifest = {
        "schema": "onnx-export-manifest-v1",
        "checkpoint": str(ckpt_path),
        "checkpoint_sha256": actual,
        "registry": str(REGISTRY),
        "onnx": str(onnx_path),
        "onnx_sha256": sha256_file(onnx_path),
        "model_arch": "JunqiActorCritic hidden=160 blocks=8",
        "opset_version": 17,
    }
    manifest_path = onnx_path.with_suffix(onnx_path.suffix + ".manifest.json")
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[ONNX] 伴随 manifest: {manifest_path}")

    # PyTorch 原生延迟
    with torch.no_grad():
        for _ in range(30):
            model(dummy_obs, dummy_mask)
    torch.cuda.synchronize()
    t0 = time.perf_counter()
    N = 200
    with torch.no_grad():
        for _ in range(N):
            model(dummy_obs, dummy_mask)
    torch.cuda.synchronize()
    pt_ms = (time.perf_counter() - t0) / N * 1000

    try:
        import onnxruntime as ort
        sess = ort.InferenceSession(str(onnx_path), providers=["CUDAExecutionProvider", "CPUExecutionProvider"])
        obs_np = np.zeros((1, 60, 17, 17), dtype=np.float32)
        mask_np = np.ones((1, T.MAX_ACTIONS), dtype=bool)
        for _ in range(30):
            sess.run(None, {"obs": obs_np, "action_mask": mask_np})
        t0 = time.perf_counter()
        for _ in range(N):
            sess.run(None, {"obs": obs_np, "action_mask": mask_np})
        ort_ms = (time.perf_counter() - t0) / N * 1000
        prov = sess.get_providers()
    except ImportError:
        ort_ms = float("nan")
        prov = "onnxruntime 未安装"

    print(f"[延迟] PyTorch cuda batch=1: {pt_ms:.2f} ms (目标 <5ms)")
    print(f"[延迟] ONNXRuntime {prov}: {ort_ms:.2f} ms")


if __name__ == "__main__":
    main()
