package main

import (
	"context"
	"html"
	"log"
	"net/http"
	_ "net/http/pprof"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"

	"mygo-desktop/internal/launcher"
)

// Desktop is the only binding exposed to the page. It reports a small,
// non-secret state and provides the single retry path used by the error page.
type Desktop struct {
	launcher *launcher.Launcher
	cfg      launcher.Config
	mu       sync.Mutex
	window   *mygo.Window
	quit     chan struct{}
	quitOnce sync.Once
	retrying bool
}

func (d *Desktop) Status() launcher.Status { return d.launcher.Status() }

func (d *Desktop) Retry() bool {
	d.mu.Lock()
	if d.retrying {
		d.mu.Unlock()
		return false
	}
	d.retrying = true
	win := d.window
	quit := d.quit
	d.mu.Unlock()
	defer func() {
		d.mu.Lock()
		d.retrying = false
		d.mu.Unlock()
	}()
	select {
	case <-quit:
		return false
	default:
	}
	if err := d.launcher.Restart(); err != nil {
		log.Printf("[desktop] retry failed: %v", err)
		return false
	}
	select {
	case <-quit:
		// 重试期间用户已关闭窗口：刚启动的子进程必须一并回收。
		d.launcher.Stop()
		return false
	default:
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := d.launcher.WaitReady(ctx); err != nil {
		log.Printf("[desktop] retry not ready: %v", err)
		return false
	}
	select {
	case <-quit:
		// 等待就绪期间也可能收到退出请求，此时不再导航窗口。
		d.launcher.Stop()
		return false
	default:
	}
	if win != nil {
		win.Page().LoadURL(d.cfg.WindowURL)
	}
	return true
}

func (d *Desktop) requestQuit() {
	d.quitOnce.Do(func() { close(d.quit) })
	// 先取消可能仍在进行的 Start，避免 Stop 之后又冒出新子进程。
	d.launcher.CancelStart()
	d.launcher.Stop()
}

func (d *Desktop) setWindow(win *mygo.Window) {
	d.mu.Lock()
	d.window = win
	d.mu.Unlock()
}

func safeError(err error, cfg launcher.Config) string {
	message := err.Error()
	// strings.ReplaceAll(path, "", ...) duplicates every rune; an unset config
	// path must never leak into the error page as mangled text.
	for _, private := range []string{cfg.DataDir, cfg.ServerDir, cfg.AdapterPath} {
		// 相对路径（如 "."）会在普通诊断文本里到处匹配，只脱敏绝对路径；
		// 同时接受 Unix 风格的前导 "/" 以便跨平台测试与容器部署。
		absolute := filepath.IsAbs(private) || strings.HasPrefix(private, "/")
		if private == "" || !absolute {
			continue
		}
		message = strings.ReplaceAll(message, private, "<私有路径>")
	}
	return html.EscapeString(message)
}

func showError(win *mygo.Window, title string, err error, cfg launcher.Config) {
	body := `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>` + html.EscapeString(title) +
		`</title><style>` +
		`:root{color-scheme:dark;font-family:system-ui,"Microsoft YaHei",sans-serif;background:#0f1115;color:#e8eaed}` +
		`body{margin:0;min-height:100vh;display:grid;place-items:center;padding:2rem;box-sizing:border-box}` +
		`main{width:min(560px,90vw);background:#1a1d23;border:1px solid #343842;border-radius:14px;padding:2rem}` +
		`h1{font-size:1.4rem;margin:0 0 1rem;color:#e3b341}pre{white-space:pre-wrap;color:#ff9c9c;font-size:.9rem}` +
		`button{font:inherit;padding:.6rem 1rem;border-radius:8px;border:0;background:#e3b341;color:#111;cursor:pointer;margin-right:.5rem}` +
		`.secondary{background:#31353d;color:#e8eaed}` +
		`</style></head><body><main><h1>` + html.EscapeString(title) +
		`</h1><p>隔离服务未就绪，已停止或正在停止。</p><pre>` + safeError(err, cfg) +
		`</pre><button id="retry">重试</button><button id="close" class="secondary">关闭窗口</button>` +
		`<script>` +
		`document.getElementById('retry').addEventListener('click',async()=>{` +
		`const b=document.getElementById('retry');b.disabled=true;b.textContent='正在重试…';` +
		`try{const ok=await window.mygo.call('Desktop.Retry');if(!ok){b.disabled=false;b.textContent='重试';}}` +
		`catch(e){b.disabled=false;b.textContent='重试';}});` +
		`document.getElementById('close').addEventListener('click',()=>window.close());` +
		`</script></main></body></html>`
	win.Page().LoadHTML(body, "")
	win.Show()
}

func showLoading(win *mygo.Window) {
	body := `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>四国军棋 · 启动中</title>` +
		`<style>:root{color-scheme:dark;font-family:system-ui,"Microsoft YaHei",sans-serif;background:#0f1115;color:#e8eaed}` +
		`body{margin:0;min-height:100vh;display:grid;place-items:center}main{text-align:center}` +
		`h1{font-size:1.3rem;color:#e3b341}p{color:#9aa0a6}button{font:inherit;padding:.5rem 1rem;border-radius:8px;border:1px solid #343842;background:#1a1d23;color:#e8eaed;cursor:pointer}</style>` +
		`</head><body><main><h1>四国军棋</h1><p>正在启动隔离服务，请稍候…</p><button onclick="window.close()">关闭窗口</button></main></body></html>`
	win.Page().LoadHTML(body, "")
	win.Show()
}

func main() {
	execPath, err := os.Executable()
	if err != nil {
		log.Fatal(err)
	}
	cfg, cfgErr := launcher.LoadConfig(filepath.Dir(execPath), ".", os.Getenv)
	desktop := &Desktop{cfg: cfg, quit: make(chan struct{})}
	if cfgErr == nil {
		desktop.launcher = launcher.New(cfg)
	} else {
		desktop.launcher = launcher.New(launcher.Config{Port: "0", WindowURL: "about:blank"})
	}
	if os.Getenv("SIGUO_DESKTOP_PPROF") == "1" {
		go func() {
			log.Printf("[desktop] pprof listening on 127.0.0.1:6060")
			if err := http.ListenAndServe("127.0.0.1:6060", nil); err != nil {
				log.Printf("[desktop] pprof stopped: %v", err)
			}
		}()
	}
	mygo.Bind(desktop)
	mygo.App.OnWillQuit(func(e *mygo.QuitEvent) { desktop.requestQuit() })

	mygo.App.WhenReady(func() {
		trusted := cfg.TrustedOrigins
		if len(trusted) == 0 {
			trusted = []string{cfg.Origin}
		}
		win := mygo.NewWindow(mygo.WindowOptions{
			Title:           "四国军棋",
			Width:           1280,
			Height:          800,
			MinWidth:        800,
			MinHeight:       600,
			BackgroundColor: "#0f1115",
			StateKey:        "siguo-junqi-desktop-main",
			Hidden:          true,
			URL:             cfg.WindowURL,
			Page: mygo.PageOptions{
				TrustedOrigins: trusted,
				DevTools:       mygo.DevToolsEnabled,
			},
		})
		desktop.setWindow(win)
		if cfgErr != nil {
			showError(win, "配置错误", cfgErr, cfg)
			return
		}
		if cfg.SkipService {
			log.Printf("[desktop] dev URL override: %s", cfg.WindowURL)
			win.Page().LoadURL(cfg.WindowURL)
			win.Show()
			return
		}
		showLoading(win)
		if err := desktop.launcher.Start(); err != nil {
			log.Printf("[desktop] start failed: %v", err)
			showError(win, "服务启动失败", err, cfg)
			return
		}
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
			defer cancel()
			if err := desktop.launcher.WaitReady(ctx); err != nil {
				select {
				case <-desktop.quit:
					return
				default:
				}
				showError(win, "服务未就绪", err, cfg)
				return
			}
			select {
			case <-desktop.quit:
				return
			default:
			}
			log.Printf("[desktop] service ready; loading %s", cfg.WindowURL)
			win.Page().LoadURL(cfg.WindowURL)
			win.Show()
		}()
	})

	if err := mygo.App.Run(); err != nil {
		desktop.requestQuit()
		log.Fatal(err)
	}
	desktop.requestQuit()
}
