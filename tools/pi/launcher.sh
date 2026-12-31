#!/bin/bash
# __TITLE__: RetroPie Ports launcher. Built with Saga Studio (AppADay 150).
# Plays game.html full screen in Chromium. Every joystick on the Pi works, with the buttons set up in EmulationStation.
# Hold Select and Start together to quit. What happened last time is in /tmp/__SLUG__.log
SELF="$(readlink -f "$0")"
GAME="$HOME/RetroPie/roms/ports/__SLUG__/game.html"
PLAY="$HOME/RetroPie/roms/ports/__SLUG__/play.html"
LOG="/tmp/__SLUG__.log"
BROWSER="$(command -v chromium-browser || command -v chromium)"

# Second half: runs inside the X screen, where the real screen size is known. There is no window manager to stretch the
# window, so the browser is told the size.
if [ "$1" = "--inside" ]; then
  SIZE="$(xrandr 2>/dev/null | sed -n 's/.*current \([0-9]*\) x \([0-9]*\).*/\1,\2/p' | head -1)"
  [ -n "$SIZE" ] || SIZE="$(cat /sys/class/graphics/fb0/virtual_size 2>/dev/null)"
  [ -n "$SIZE" ] || SIZE="1280,720"
  echo "Screen $SIZE"
  xset s off -dpms 2>/dev/null
  exec "$BROWSER" --kiosk --noerrdialogs --disable-infobars --disable-session-crashed-bubble --no-first-run --autoplay-policy=no-user-gesture-required --disable-features=Translate --user-data-dir="$HOME/.config/__SLUG__-chromium" --window-position=0,0 --window-size="$SIZE" $SAGA_FLAGS "file://$PLAY#retropie"
fi

if [ -z "$BROWSER" ] || [ ! -f "$GAME" ]; then
  echo "Cannot start __TITLE__: Chromium or game.html is missing. Run install.sh again."
  sleep 6
  exit 1
fi

# The joystick reader. It makes play.html (the game plus a few lines that take the joystick from here instead of from the
# browser), sends every press to the game, and closes the game on Select plus Start.
rm -f "$PLAY"
python3 - "$GAME" "$PLAY" >"$LOG" 2>&1 <<'PY' &
import array, fcntl, glob, json, os, queue, select, struct, subprocess, sys, threading, time
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, HTTPServer
from socketserver import ThreadingMixIn

GAME, PLAY = sys.argv[1], sys.argv[2]
DEV = os.environ.get("SAGA_JS", "/dev/input/js*")
SYS = os.environ.get("SAGA_SYS", "/sys/class/input")
CFG = [os.path.expanduser("~/.emulationstation/es_input.cfg"), "/etc/emulationstation/es_input.cfg", "/opt/retropie/configs/all/emulationstation/es_input.cfg"]
WANT = ("up", "down", "left", "right", "a", "b", "start", "select")
# Used for a joystick EmulationStation has no entry for.
USUAL = {"up": [("axis", 1, -1), ("hat", 0, 1)], "down": [("axis", 1, 1), ("hat", 0, 4)], "left": [("axis", 0, -1), ("hat", 0, 8)], "right": [("axis", 0, 1), ("hat", 0, 2)],
         "a": [("button", 0, 1)], "b": [("button", 1, 1)], "start": [("button", 7, 1), ("button", 9, 1)], "select": [("button", 6, 1), ("button", 8, 1)]}

def say(*a):
    print(*a)
    sys.stdout.flush()

def layouts():
    out = []
    for path in CFG:
        try:
            root = ET.parse(path).getroot()
        except Exception:
            continue
        for c in root.iter("inputConfig"):
            g = (c.get("deviceGUID") or "").lower()
            if c.get("type") != "joystick" or len(g) < 32:
                continue
            m = {}
            for i in c.iter("input"):
                n = i.get("name")
                if n in WANT:
                    try:
                        m.setdefault(n, []).append((i.get("type"), int(i.get("id")), int(i.get("value"))))
                    except (TypeError, ValueError):
                        pass
            if m:
                out.append((g[10:12] + g[8:10], g[18:20] + g[16:18], g[26:28] + g[24:26], m))
    return out

def layout_for(ids):
    known = layouts()
    for full in (True, False):
        for v, p, ver, m in known:
            if v == ids[0] and p == ids[1] and (ver == ids[2] or not full):
                return m, "EmulationStation layout"
    return USUAL, "usual layout"

def read(path):
    try:
        with open(path) as f:
            return f.read().strip()
    except Exception:
        return ""

class Pad:
    def __init__(self, path):
        self.path = path
        self.fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK)
        base = os.path.join(SYS, os.path.basename(path), "device")
        ids = [read(os.path.join(base, "id", k)).lower() for k in ("vendor", "product", "version")]
        self.map, how = layout_for(ids)
        # The kernel numbers a hat after the sticks; EmulationStation counts hats on their own.
        codes = []
        try:
            n = array.array("B", [0])
            fcntl.ioctl(self.fd, 0x80016A11, n, True)
            b = array.array("B", [0] * 64)
            fcntl.ioctl(self.fd, 0x80406A32, b, True)
            codes = list(b[:n[0]])
        except Exception:
            codes = list(range(8))
        self.sticks = [i for i, c in enumerate(codes) if not 0x10 <= c <= 0x17]
        self.hats = dict((c - 0x10, i) for i, c in enumerate(codes) if 0x10 <= c <= 0x17)
        self.buttons, self.axes = {}, {}
        say(path, read(os.path.join(base, "name")), ":".join(ids), how)

    def feed(self):
        data = os.read(self.fd, 8 * 64)
        if not data:
            raise OSError("gone")
        for k in range(0, len(data) - 7, 8):
            t, v, kind, n = struct.unpack("IhBB", data[k:k + 8])
            first = kind & 0x80
            kind &= 0x7F
            if kind == 1:
                self.buttons[n] = bool(v) and not first
            elif kind == 2:
                self.axes[n] = 0 if first else v

    def on(self, name):
        for kind, i, v in self.map.get(name, []):
            if kind == "button" and self.buttons.get(i):
                return True
            if kind == "axis" and i < len(self.sticks) and self.axes.get(self.sticks[i], 0) * (1 if v > 0 else -1) > 16000:
                return True
            if kind == "hat":
                x, y = self.axes.get(self.hats.get(2 * i, -1), 0), self.axes.get(self.hats.get(2 * i + 1, -1), 0)
                if (v & 1 and y < -16000) or (v & 4 and y > 16000) or (v & 8 and x < -16000) or (v & 2 and x > 16000):
                    return True
        return False

listeners, state, lock = [], [], threading.Lock()

class Feed(BaseHTTPRequestHandler):
    def do_GET(self):
        q = queue.Queue()
        with lock:
            listeners.append(q)
            q.put(list(state))
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(b"retry: 500\n\n")
            while True:
                try:
                    m = "data: " + json.dumps(q.get(timeout=5)) + "\n\n"
                except queue.Empty:
                    m = ": still here\n\n"
                self.wfile.write(m.encode())
                self.wfile.flush()
        except Exception:
            pass
        finally:
            with lock:
                if q in listeners:
                    listeners.remove(q)
    def log_message(self, *a):
        pass

class Server(ThreadingMixIn, HTTPServer):
    daemon_threads = True

server = Server(("127.0.0.1", 0), Feed)
threading.Thread(target=server.serve_forever, daemon=True).start()

HEAD = """<script>(function(){var on=[],at={up:12,down:13,left:14,right:15,a:0,b:1,start:9,select:8};
function pad(){var b=[],i;for(i=0;i<17;i++)b.push({pressed:false,touched:false,value:0});on.forEach(function(n){var x=b[at[n]];if(x){x.pressed=x.touched=true;x.value=1;}});
return{id:"RetroPie joystick",index:0,connected:true,mapping:"standard",axes:[0,0,0,0],buttons:b,timestamp:Date.now()};}
try{Object.defineProperty(navigator,"getGamepads",{configurable:true,value:function(){return[pad()];}});}catch(e){}
var s=new EventSource("http://127.0.0.1:PORT/");s.onmessage=function(e){try{on=JSON.parse(e.data);}catch(x){on=[];}};s.onerror=function(){on=[];};})();</script>""".replace("PORT", str(server.server_port))
with open(GAME, encoding="utf-8") as f:
    page = f.read()
cut = page.find("<head>")
cut = cut + 6 if cut >= 0 else 0
with open(PLAY + ".new", "w", encoding="utf-8") as f:
    f.write(page[:cut] + HEAD + page[cut:])
os.rename(PLAY + ".new", PLAY)
say("ready on port", server.server_port)

pads, scan = {}, 0
while True:
    if time.time() > scan:
        scan = time.time() + 2
        for p in sorted(glob.glob(DEV)):
            if p not in pads:
                try:
                    pads[p] = Pad(p)
                except Exception as e:
                    say(p, "cannot be read:", e)
                    pads[p] = None
        for p in list(pads):
            if not os.path.exists(p):
                del pads[p]
    live = dict((x.fd, x) for x in pads.values() if x)
    if live:
        for fd in select.select(list(live), [], [], 1)[0]:
            try:
                live[fd].feed()
            except BlockingIOError:
                pass
            except OSError:
                os.close(fd)
                del pads[live[fd].path]
    else:
        time.sleep(1)
    now = [n for n in WANT if any(x and x.on(n) for x in pads.values())]
    if now != state:
        with lock:
            state[:] = now
            for q in listeners:
                q.put(list(now))
    if any(x and x.on("select") and x.on("start") for x in pads.values()):
        say("Select and Start: closing the game")
        subprocess.call(["pkill", "-f", "file://" + PLAY])
        break
PY
READER=$!
for i in $(seq 1 100); do [ -f "$PLAY" ] && break; sleep 0.1; done
if [ ! -f "$PLAY" ]; then echo "The joystick reader did not start, so the game opens without it." >>"$LOG"; cp "$GAME" "$PLAY"; fi

if [ -n "$DISPLAY" ] || [ -n "$WAYLAND_DISPLAY" ]; then
  /bin/bash "$SELF" --inside >>"$LOG" 2>&1
else
  VT="$(fgconsole 2>/dev/null || echo 1)"
  xinit /bin/bash "$SELF" --inside -- :0 -nocursor "vt$VT" >>"$LOG" 2>&1
fi
kill "$READER" 2>/dev/null
rm -f "$PLAY"
exit 0
