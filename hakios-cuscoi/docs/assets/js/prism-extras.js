// Device tree has no Prism grammar; C is close enough.
if (window.Prism && Prism.languages.c) {
  Prism.languages.dts = Prism.languages.c;
  Prism.languages.dtsi = Prism.languages.c;
  Prism.languages.defconfig = Prism.languages.bash;
}
