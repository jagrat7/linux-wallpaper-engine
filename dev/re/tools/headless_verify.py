"""Verifies the renderer's --headless screenshot and --frame-stream modes against windowed captures.

Usage: python3 -I -B dev/re/tools/headless_verify.py <spec.json>

The spec supplies `renderer` (the candidate executable), `assets`, `out` (evidence folder),
`xvfb_display` (a private X server for the windowed baselines and the X11 run), `size` ([w, h]),
`fps` and `projects` (name to folder). For every project it runs two windowed baselines on the
private X server, then headless captures under the live session (Hyprland, when present), the
private X server and no display server at all. While each headless run is alive, `hyprctl
clients -j` and `hyprctl activewindow -j` are polled to prove that no window is mapped and focus
never moves. A one-second frame stream checks the stream header, frame size and pacing.
"""

import json
import os
import socket
import struct
import subprocess
import sys
import time
import zlib


def decode_png(path):
    with open(path, 'rb') as handle:
        data = handle.read()
    assert data[:8] == b'\x89PNG\r\n\x1a\n', path
    offset, idat, header = 8, b'', None
    while offset < len(data):
        length, kind = struct.unpack('>I4s', data[offset:offset + 8])
        chunk = data[offset + 8:offset + 8 + length]
        if kind == b'IHDR':
            header = struct.unpack('>IIBBBBB', chunk)
        elif kind == b'IDAT':
            idat += chunk
        offset += 12 + length
    width, height, depth, color, _, _, interlace = header
    assert depth == 8 and color in (2, 6) and interlace == 0, (path, header)
    channels = 3 if color == 2 else 4
    raw = zlib.decompress(idat)
    stride = width * channels
    rows, previous = [], bytearray(stride)
    for y in range(height):
        kind = raw[y * (stride + 1)]
        line = bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        for x in range(stride):
            left = line[x - channels] if x >= channels else 0
            up = previous[x]
            corner = previous[x - channels] if x >= channels else 0
            if kind == 1:
                line[x] = (line[x] + left) & 0xFF
            elif kind == 2:
                line[x] = (line[x] + up) & 0xFF
            elif kind == 3:
                line[x] = (line[x] + (left + up) // 2) & 0xFF
            elif kind == 4:
                estimate = left + up - corner
                pa, pb, pc = abs(estimate - left), abs(estimate - up), abs(estimate - corner)
                line[x] = (line[x] + (left if pa <= pb and pa <= pc else up if pb <= pc else corner)) & 0xFF
        rows.append(bytes(line))
        previous = line
    rgb = bytearray()
    for line in rows:
        if channels == 3:
            rgb += line
        else:
            for x in range(width):
                rgb += line[x * 4:x * 4 + 3]
    return width, height, bytes(rgb)


def compare(first, second):
    w1, h1, a = decode_png(first)
    w2, h2, b = decode_png(second)
    if (w1, h1) != (w2, h2):
        return {'sizes': [[w1, h1], [w2, h2]]}
    total, large = 0, 0
    for index in range(0, len(a), 3):
        difference = max(abs(a[index] - b[index]), abs(a[index + 1] - b[index + 1]), abs(a[index + 2] - b[index + 2]))
        total += abs(a[index] - b[index]) + abs(a[index + 1] - b[index + 1]) + abs(a[index + 2] - b[index + 2])
        if difference > 32:
            large += 1
    pixels = w1 * h1
    return {'mean_abs_diff': round(total / (pixels * 3), 3), 'pixels_over_32_pct': round(100 * large / pixels, 3)}


def hyprctl(*args):
    try:
        return json.loads(subprocess.run(['hyprctl', *args, '-j'], capture_output=True, text=True, timeout=2).stdout)
    except Exception:
        return None


def common_args(spec, project):
    width, height = spec['size']
    return [
        '--window', f'0x0x{width}x{height}', '--silent', '--no-audio-processing', '--disable-mouse',
        '--no-fullscreen-pause', '--assets-dir', spec['assets'], '--screenshot-delay', '5', '--fps', str(spec['fps']),
    ]


def x11_env(spec):
    env = {k: v for k, v in os.environ.items() if k not in ('WAYLAND_DISPLAY', 'HYPRLAND_INSTANCE_SIGNATURE')}
    env.update(DISPLAY=spec['xvfb_display'], SDL_VIDEODRIVER='x11', XDG_SESSION_TYPE='x11')
    return env


def no_display_env():
    drop = ('WAYLAND_DISPLAY', 'HYPRLAND_INSTANCE_SIGNATURE', 'DISPLAY', 'XDG_SESSION_TYPE')
    return {k: v for k, v in os.environ.items() if k not in drop}


def windowed(spec, project, png, log):
    """The maker's existing capture: a window, killed once the PNG stops growing."""
    args = [spec['renderer'], *common_args(spec, project), '--screenshot', png, project]
    with open(log, 'w') as handle:
        process = subprocess.Popen(args, env=x11_env(spec), stdout=handle, stderr=subprocess.STDOUT)
    start, last = time.monotonic(), -1
    while time.monotonic() - start < 30:
        size = os.path.getsize(png) if os.path.exists(png) else 0
        if size > 0 and size == last:
            break
        last = size
        time.sleep(0.1)
    process.terminate()
    process.wait(5)
    return round(time.monotonic() - start, 3)


def headless(spec, project, png, log, env, watch):
    args = [spec['renderer'], '--headless', *common_args(spec, project), '--screenshot', png, project]
    before_focus = hyprctl('activewindow') if watch else None
    before_clients = {c['address'] for c in hyprctl('clients') or []} if watch else set()
    start = time.monotonic()
    with open(log, 'w') as handle:
        process = subprocess.Popen(args, env=env, stdout=handle, stderr=subprocess.STDOUT)
    polls, mapped, focus_changes = 0, [], []
    while process.poll() is None and time.monotonic() - start < 30:
        if watch:
            clients = hyprctl('clients') or []
            polls += 1
            for client in clients:
                if client['pid'] == process.pid or client['address'] not in before_clients:
                    mapped.append({'title': client['title'], 'class': client['class'], 'pid': client['pid']})
            focus = hyprctl('activewindow') or {}
            if before_focus is not None and focus.get('address') != before_focus.get('address'):
                focus_changes.append(focus.get('title'))
        else:
            time.sleep(0.02)
    if process.poll() is None:
        process.kill()
    code = process.wait()
    return {
        'exit_code': code,
        'seconds_to_exit': round(time.monotonic() - start, 3),
        'png': os.path.exists(png) and os.path.getsize(png) > 0,
        'hyprctl_polls': polls,
        'windows_seen': mapped,
        'focus_changes': focus_changes,
    }


def process_usage(pid):
    """CPU seconds (user + system) and resident memory in MiB of one process."""
    with open(f'/proc/{pid}/stat') as handle:
        fields = handle.read().rsplit(')', 1)[1].split()
    ticks = os.sysconf('SC_CLK_TCK')
    with open(f'/proc/{pid}/status') as handle:
        rss = next(int(line.split()[1]) for line in handle if line.startswith('VmRSS'))
    return (int(fields[11]) + int(fields[12])) / ticks, rss / 1024


def stream(spec, project, log, seconds=3.0, pause=2.0):
    width, height = spec['size']
    # a socket pair, as Node's child_process hands a child for an extra 'pipe' stdio entry
    reading, writing = socket.socketpair()
    read_end, write_end = reading.detach(), writing.detach()
    args = [
        spec['renderer'], '--headless', *common_args(spec, project), '--frame-stream', f'/dev/fd/{write_end}', project
    ]
    with open(log, 'w') as handle:
        process = subprocess.Popen(
            args, env=no_display_env(), stdout=handle, stderr=subprocess.STDOUT, pass_fds=(write_end,)
        )
    os.close(write_end)
    frame_size = 16 + width * height * 4
    reader = os.fdopen(read_end, 'rb', buffering=0)
    buffer = b''

    def next_frame():
        nonlocal buffer
        while len(buffer) < frame_size:
            chunk = reader.read(frame_size - len(buffer))
            if not chunk:
                return None
            buffer += chunk
        magic, w, h, number = struct.unpack('<4sIII', buffer[:16])
        assert magic == b'LWEF' and (w, h) == (width, height), (magic, w, h)
        buffer = buffer[frame_size:]
        return number

    numbers = [next_frame()]
    first = time.monotonic()
    cpu_start, _ = process_usage(process.pid)
    while time.monotonic() - first < seconds:
        numbers.append(next_frame())
    elapsed = time.monotonic() - first
    cpu_streaming, rss_streaming = process_usage(process.pid)
    # stop reading: the engine must stop rendering rather than queue frames
    time.sleep(pause)
    cpu_paused, rss_paused = process_usage(process.pid)
    after_pause = [next_frame(), next_frame(), next_frame()]
    reader.close()
    stop_start = time.monotonic()
    code = process.wait(10)
    return {
        'frames': len(numbers),
        'fps_measured': round((len(numbers) - 1) / elapsed, 2),
        'sequential': numbers == list(range(numbers[0], numbers[0] + len(numbers))),
        'engine_cpu_pct_streaming': round(100 * (cpu_streaming - cpu_start) / elapsed, 1),
        'engine_rss_mib_streaming': round(rss_streaming, 1),
        'engine_cpu_pct_paused': round(100 * (cpu_paused - cpu_streaming) / pause, 1),
        'engine_rss_mib_paused': round(rss_paused, 1),
        'last_frame_before_pause': numbers[-1],
        'frames_after_pause': after_pause,
        'exit_code_after_reader_closed': code,
        'seconds_to_exit_after_close': round(time.monotonic() - stop_start, 3),
    }


def main():
    spec = json.load(open(sys.argv[1]))
    os.makedirs(spec['out'], exist_ok=True)
    watch = bool(os.environ.get('HYPRLAND_INSTANCE_SIGNATURE'))
    results = {}
    for name, project in spec['projects'].items():
        base = os.path.join(spec['out'], name)
        entry = {
            'windowed_seconds': [
                windowed(spec, project, f'{base}-window-a.png', f'{base}-window-a.log'),
                windowed(spec, project, f'{base}-window-b.png', f'{base}-window-b.log'),
            ],
            'headless_session': headless(spec, project, f'{base}-headless.png', f'{base}-headless.log', dict(os.environ), watch),
            'headless_x11': headless(spec, project, f'{base}-headless-x11.png', f'{base}-headless-x11.log', x11_env(spec), watch),
            'headless_no_display': headless(
                spec, project, f'{base}-headless-nodisplay.png', f'{base}-headless-nodisplay.log', no_display_env(), watch
            ),
        }
        entry['window_vs_window'] = compare(f'{base}-window-a.png', f'{base}-window-b.png')
        entry['headless_vs_window'] = compare(f'{base}-headless.png', f'{base}-window-a.png')
        entry['headless_x11_vs_window'] = compare(f'{base}-headless-x11.png', f'{base}-window-a.png')
        if spec.get('stream', True):
            entry['stream'] = stream(spec, project, f'{base}-stream.log')
        results[name] = entry
        print(name, json.dumps(entry), flush=True)
    with open(os.path.join(spec['out'], 'results.json'), 'w') as handle:
        json.dump(results, handle, indent=2)


if __name__ == '__main__':
    main()
