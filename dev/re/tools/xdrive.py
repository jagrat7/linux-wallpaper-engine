#!/usr/bin/env python3
"""Drive X11 windows with XTEST without sending Wayland input."""
import argparse
import ctypes as c
import subprocess

x = c.CDLL('libX11.so.6')
t = c.CDLL('libXtst.so.6')
x.XOpenDisplay.argtypes = [c.c_char_p]
x.XOpenDisplay.restype = c.c_void_p
x.XDefaultRootWindow.argtypes = [c.c_void_p]
x.XDefaultRootWindow.restype = c.c_ulong
x.XTranslateCoordinates.argtypes = [c.c_void_p, c.c_ulong, c.c_ulong, c.c_int, c.c_int, c.POINTER(c.c_int), c.POINTER(c.c_int), c.POINTER(c.c_ulong)]
x.XGetGeometry.argtypes = [c.c_void_p, c.c_ulong, c.POINTER(c.c_ulong), c.POINTER(c.c_int), c.POINTER(c.c_int), c.POINTER(c.c_uint), c.POINTER(c.c_uint), c.POINTER(c.c_uint), c.POINTER(c.c_uint)]
x.XStringToKeysym.argtypes = [c.c_char_p]
x.XStringToKeysym.restype = c.c_ulong
x.XKeysymToKeycode.argtypes = [c.c_void_p, c.c_ulong]
x.XKeysymToKeycode.restype = c.c_uint
x.XFlush.argtypes = [c.c_void_p]
t.XTestFakeMotionEvent.argtypes = [c.c_void_p, c.c_int, c.c_int, c.c_int, c.c_ulong]
t.XTestFakeButtonEvent.argtypes = [c.c_void_p, c.c_uint, c.c_int, c.c_ulong]
t.XTestFakeKeyEvent.argtypes = [c.c_void_p, c.c_uint, c.c_int, c.c_ulong]
d = x.XOpenDisplay(None)
if not d:
    raise SystemExit('Cannot open DISPLAY')

def geometry(window):
    root, child = c.c_ulong(), c.c_ulong()
    px, py, rx, ry = c.c_int(), c.c_int(), c.c_int(), c.c_int()
    w, h, border, depth = c.c_uint(), c.c_uint(), c.c_uint(), c.c_uint()
    if not x.XGetGeometry(d, window, c.byref(root), c.byref(px), c.byref(py), c.byref(w), c.byref(h), c.byref(border), c.byref(depth)):
        raise SystemExit('Cannot read window geometry')
    x.XTranslateCoordinates(d, window, x.XDefaultRootWindow(d), 0, 0, c.byref(rx), c.byref(ry), c.byref(child))
    return rx.value, ry.value, w.value, h.value

def key(name, down):
    code = x.XKeysymToKeycode(d, x.XStringToKeysym(name.encode()))
    if not code:
        raise SystemExit(f'Unknown key: {name}')
    t.XTestFakeKeyEvent(d, code, down, 0)

p = argparse.ArgumentParser()
p.add_argument('window', type=lambda s: int(s, 0))
p.add_argument('action', choices=['geometry', 'click', 'key', 'type', 'screenshot'])
p.add_argument('args', nargs='*')
a = p.parse_args()
if a.action == 'geometry':
    print(*geometry(a.window))
elif a.action == 'screenshot':
    subprocess.run(['import', '-window', hex(a.window), a.args[0]], check=True)
elif a.action == 'click':
    rx, ry, _, _ = geometry(a.window)
    t.XTestFakeMotionEvent(d, -1, rx + int(a.args[0]), ry + int(a.args[1]), 0)
    t.XTestFakeButtonEvent(d, 1, 1, 0)
    t.XTestFakeButtonEvent(d, 1, 0, 0)
elif a.action == 'type':
    special = {' ': 'space', '/': 'slash', '\\': 'backslash', '.': 'period', '-': 'minus', '_': 'underscore', ':': 'colon'}
    for ch in a.args[0]:
        name = special.get(ch, ch.lower())
        shifted = ch.isupper() or ch in '_:'
        if shifted:
            key('Shift_L', 1)
        key(name, 1)
        key(name, 0)
        if shifted:
            key('Shift_L', 0)
elif a.action == 'key':
    for name in a.args:
        key(name, 1)
    for name in reversed(a.args):
        key(name, 0)
x.XFlush(d)
