# Lovely from our fork's release, the build engine.json names and every other package
# of the app ships (ADR 0020). The release bundles most of its libraries;
# autoPatchelfHook points it at Nix's loader and at these for the rest, which the
# release leaves to the system.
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
let
  engine = lib.importJSON ../../engine.json;
in
stdenv.mkDerivation (finalAttrs: {
  pname = "lovely";
  inherit (engine) version;

  src = fetchurl {
    url = "https://github.com/${engine.repo}/releases/download/v${finalAttrs.version}/lovely-${finalAttrs.version}-linux-x86_64.tar.gz";
    inherit (engine) sha256;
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
