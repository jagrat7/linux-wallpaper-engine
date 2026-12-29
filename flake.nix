{
  description = "Linux Wallpaper Engine Flake";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
    bun2nix = {
      url = "github:nix-community/bun2nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    { self, ... }@inputs:
    inputs.flake-utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = import inputs.nixpkgs {
          inherit system;
          overlays = [ inputs.bun2nix.overlays.default ];
        };

        src = pkgs.nix-gitignore.gitignoreSourcePure [
          ./.gitignore
          ".repos/"
        ] ./.;

        # Specific Electron version (should match the project's package.json)
        # (for minor version bumps, flake lock needs to be bumped)
        electron = pkgs.electron_39; # v39.7.0

        package = pkgs.lib.importJSON ./package.json;

        # The engine, on the app's PATH here rather than in its resources (ADR 0020). It is
        # built for x86_64 only; elsewhere nixpkgs' upstream build stands in, so the flake
        # still builds, and the app says Lovely could not start
        lovely =
          if system == "x86_64-linux" then
            pkgs.callPackage ./distro/nix/lovely.nix { }
          else
            pkgs.linux-wallpaperengine;
      in
      {
        devShells.default =
          pkgs.callPackage ./distro/nix/shell.nix
            { inherit package electron lovely; };

        packages.default =
          pkgs.callPackage ./distro/nix/package.nix
            { inherit src package electron lovely; };

        packages.lovely = lovely;
      }
    );
}
