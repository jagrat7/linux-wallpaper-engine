"""Measure isolated Linux renderer processes from a JSON spec; outputs stay under dev/re/out/."""

import hashlib
import json
import os
from pathlib import Path
import signal
import shutil
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET


def gpu_memory(pid):
    if shutil.which("nvidia-smi") is None:
        return None
    try:
        run = subprocess.run(["nvidia-smi", "-q", "-x"], capture_output=True, timeout=5)
    except subprocess.TimeoutExpired:
        return None
    if run.returncode:
        return None
    try:
        processes = ET.fromstring(run.stdout).findall(".//process_info")
    except ET.ParseError:
        return None
    for process in processes:
        if process.findtext("pid") == str(pid):
            value = process.findtext("used_memory", "").split()
            return int(value[0]) if value and value[0].isdigit() else None
    return None


def main():
    spec = json.loads(Path(sys.argv[1]).read_text())
    output = Path(tempfile.mkdtemp(prefix="renderer-benchmark-", dir=Path(__file__).resolve().parents[1] / "out"))
    environment = dict(os.environ, DISPLAY=spec["display"], SDL_VIDEODRIVER="x11", XDG_SESSION_TYPE="x11")
    environment.pop("WAYLAND_DISPLAY", None)
    environment.pop("HYPRLAND_INSTANCE_SIGNATURE", None)
    results = []
    for renderer in spec["renderers"]:
        for name, project in spec["projects"].items():
            stem = renderer["label"] + "-" + name
            screenshot = output / (stem + ".png")
            window = spec.get("window", "0x0x256x256")
            command = [renderer["binary"], "--window", window, "--silent", "--no-audio-processing",
                       "--no-fullscreen-pause", "--disable-mouse", "--assets-dir", spec["assets"],
                       "--screenshot", str(screenshot), "--screenshot-delay", "3", "--fps", "6", project]
            samples = []
            completed_frame = False
            start = time.monotonic()
            with (output / (stem + ".log")).open("wb") as log:
                process = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, env=environment,
                                           cwd=str(Path(renderer["binary"]).parent))
                try:
                    while True:
                        pid, status, usage = os.wait4(process.pid, os.WNOHANG)
                        if pid:
                            process.returncode = os.waitstatus_to_exitcode(status)
                            break
                        if time.monotonic() - start > 25:
                            os.kill(process.pid, signal.SIGKILL)
                            _, status, usage = os.wait4(process.pid, 0)
                            process.returncode = os.waitstatus_to_exitcode(status)
                            break
                        if not completed_frame and screenshot.exists():
                            image = screenshot.read_bytes()
                            if image.startswith(b"\x89PNG\r\n\x1a\n") and image[-12:] == b"\0\0\0\0IEND\xaeB`\x82":
                                completed_frame = True
                                os.kill(process.pid, signal.SIGTERM)
                        value = gpu_memory(process.pid)
                        if value is not None:
                            samples.append(value)
                        time.sleep(0.25)
                finally:
                    if process.returncode is None:
                        try:
                            os.kill(process.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                        try:
                            _, status, _ = os.wait4(process.pid, 0)
                            process.returncode = os.waitstatus_to_exitcode(status)
                        except ChildProcessError:
                            pass
            result = {"renderer": renderer["label"], "scene": name, "window": window, "exit": process.returncode,
                      "elapsed_seconds": time.monotonic() - start, "user_seconds": usage.ru_utime,
                      "system_seconds": usage.ru_stime, "peak_rss_mib": usage.ru_maxrss / 1024,
                      "gpu_samples_mib": samples, "peak_sampled_gpu_mib": max(samples) if samples else None,
                      "library_sha256": hashlib.sha256(Path(renderer["library"]).read_bytes()).hexdigest()}
            results.append(result)
            (output / "results.json").write_text(json.dumps(results, indent=2) + "\n")
            assert completed_frame and process.returncode in (0, -signal.SIGTERM), result
            print(json.dumps(result), flush=True)
    print(f"Evidence: {output}")


if __name__ == "__main__":
    main()
