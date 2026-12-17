declare module 'spectral.js' {
  namespace spectral {
    class Color {
      sRGB: [number, number, number];
      lRGB: [number, number, number];
      R: number[];
      XYZ: [number, number, number];
      readonly OKLab: [number, number, number];
      readonly OKLCh: [number, number, number];
      readonly KS: number[];
      readonly luminance: number;
      tintingStrength: number;

      constructor(color: string | number[]);
      inGamut(options?: { epsilon?: number }): boolean;
      toGamut(options?: { method?: 'clip' | 'map' }): Color;
      toString(options?: { format?: 'hex' | 'rgb'; method?: 'clip' | 'map' }): string;
    }

    function mix(...colors: [Color, number][]): Color;
    function palette(a: Color, b: Color, size: number): Color[];
    function gradient(t: number, ...colors: [Color, number][]): Color;
  }

  export default spectral;
}
