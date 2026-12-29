# Lovely from our fork's release (ADR 0017), the same build the app
# downloads on other distributions. The release bundles most of its libraries;
# autoPatchelfHook points it at Nix's loader and at these for the rest, which the
# release leaves to the system. The version is the app's `requires.since`, and the
# app's release workflow refuses to ship while they differ.
{
  lib,
  stdenv,
  fetchurl,
  autoPatchelfHook,

  alsa-lib,
  at-spi2-core,
  bzip2,
  cups,
  dbus,
  expat,
  fontconfig,
  freetype,
  harfbuzz,
  glib,
  harfbuzz,
  libdrm,
  libffi,
  libgbm,
  libgcrypt,
  libglvnd,
  libgpg-error,
  libpulseaudio,
  libx11,
  libxcb,
  libxcomposite,
  libxcursor,
  libxdamage,
  libxext,
  libxfixes,
  libxi,
  libxkbcommon,
  libxrandr,
  libxrender,
  lz4,
  nspr,
  nss,
  udev,
  vulkan-loader,
  wayland,
  xz,
  zlib,
  zstd,
}:
stdenv.mkDerivation (finalAttrs: {
  pname = "lovely";
  version = "1.5.1";

  src = fetchurl {
    url = "https://github.com/jagrat7/lovely/releases/download/v${finalAttrs.version}/lovely-${finalAttrs.version}-linux-x86_64.tar.gz";
    hash = "sha256-al0Kk4L+V+PKJUH08OT6sh5KSKdtmDpQDaB0L+LO9wM=";
  };

  nativeBuildInputs = [ autoPatchelfHook ];

  buildInputs = [
    alsa-lib
    at-spi2-core
    bzip2
    cups
    dbus
    expat
    fontconfig
    freetype
    harfbuzz
    glib
    harfbuzz
    libdrm
    libffi
    libgbm
    libgcrypt
    libglvnd
    libgpg-error
    libpulseaudio
    libx11
    libxcb
    libxcomposite
    libxcursor
    libxdamage
    libxext
    libxfixes
    libxi
    libxkbcommon
    libxrandr
    libxrender
    lz4
    nspr
    nss
    stdenv.cc.cc.lib
    udev
    wayland
    xz
    zlib
    zstd
  ];

  # Opened at run time rather than linked: the GPU, sound and input libraries
  runtimeDependencies = [
    libglvnd
    libpulseaudio
    libxkbcommon
    udev
    vulkan-loader
  ];

  dontConfigure = true;
  dontBuild = true;
  # The release is stripped already, and stripping CEF again breaks it
  dontStrip = true;

  installPhase = ''
    runHook preInstall
    mkdir -p $out/lib/lovely $out/bin
    cp -a . $out/lib/lovely/
    # CEF finds its files next to the program it was started as, through the link
    ln -s $out/lib/lovely/lovely $out/bin/lovely
    runHook postInstall
  '';

  meta = {
    description = "Wallpaper Engine wallpapers on Linux, from WallpaperX's fork";
    homepage = "https://github.com/jagrat7/lovely";
    license = lib.licenses.gpl3Only;
    sourceProvenance = [ lib.sourceTypes.binaryNativeCode ];
    platforms = [ "x86_64-linux" ];
    mainProgram = "lovely";
  };
})
