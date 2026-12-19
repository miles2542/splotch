export interface NamedStudioColor {
  readonly name: string;
  readonly hex: string;
}

/**
 * 136 curated studio-pigment and editorial color names spanning the full reachable
 * Kubelka-Munk gamut for evocative targets, Swatchbook collection, and dynamic OG previews.
 * Kept dependency-free so both the browser bundle and Cloudflare Edge Functions share it verbatim.
 */
export const STUDIO_COLOR_NAMES: readonly NamedStudioColor[] = [
  // Whites, Creams & Warm Neutrals
  { name: 'Porcelain Chalk', hex: '#F4F1EA' },
  { name: 'Raw Linen', hex: '#E8DFD1' },
  { name: 'Oat Milk', hex: '#E5D9C5' },
  { name: 'Warm Alabaster', hex: '#EFE5D5' },
  { name: 'Parchment', hex: '#DFCFAF' },
  { name: 'Almond Biscuit', hex: '#D8C2A2' },
  { name: 'Dune Sand', hex: '#CBB390' },
  { name: 'Toasted Sesame', hex: '#B99F7D' },
  { name: 'Driftwood', hex: '#9E8970' },
  { name: 'Warm Taupe', hex: '#8A7968' },
  { name: 'Mushroom Clay', hex: '#7C6D60' },
  { name: 'Stoneware', hex: '#6D655E' },

  // Cool Grays & Charcoals
  { name: 'Cloud Mist', hex: '#D8DCE0' },
  { name: 'Silver Birch', hex: '#BEC4CA' },
  { name: 'Pigeon Gray', hex: '#9EA6B0' },
  { name: 'Rainy Slate', hex: '#7D8793' },
  { name: 'Pewter Wash', hex: '#68717C' },
  { name: 'Storm Graphite', hex: '#525963' },
  { name: 'Wet Asphalt', hex: '#3E434B' },
  { name: 'Inkwell', hex: '#2B2F36' },

  // Pinks, Roses & Berries
  { name: 'Blush Petal', hex: '#EFCAD3' },
  { name: 'Sakura Milk', hex: '#E8B6C6' },
  { name: 'Peony Pink', hex: '#E295B0' },
  { name: 'Rosewater', hex: '#D989A1' },
  { name: 'Antique Rose', hex: '#C67B8E' },
  { name: 'Dusty Berry', hex: '#B36B7E' },
  { name: 'Pressed Fig', hex: '#9A546A' },
  { name: 'Wild Raspberry', hex: '#C83E6B' },
  { name: 'Hibiscus Punch', hex: '#D44D73' },
  { name: 'Dragonfruit', hex: '#C42E6D' },
  { name: 'Cranberry Jam', hex: '#99284C' },
  { name: 'Mulberry Ink', hex: '#732844' },
  { name: 'Velvet Plum', hex: '#5D2940' },

  // Reds, Corals & Terracottas
  { name: 'Peach Sorbet', hex: '#F0B7A1' },
  { name: 'Apricot Cream', hex: '#EEAB8A' },
  { name: 'Coral Reef', hex: '#E47B64' },
  { name: 'Persimmon', hex: '#DE6244' },
  { name: 'Poppy Vermilion', hex: '#DC4732' },
  { name: 'Studio Crimson', hex: '#C43133' },
  { name: 'Cherry Lacquer', hex: '#A92832' },
  { name: 'Garnet Wine', hex: '#7D2630' },
  { name: 'Terracotta Clay', hex: '#C2674A' },
  { name: 'Kiln Brick', hex: '#A84E39' },
  { name: 'Rust Oxide', hex: '#8F402E' },
  { name: 'Burnt Sienna', hex: '#82432F' },
  { name: 'Paprika Dust', hex: '#B85437' },
  { name: 'Canyon Red', hex: '#9D4635' },

  // Oranges, Ambers & Ochres
  { name: 'Tangerine Peel', hex: '#E88032' },
  { name: 'Marigold', hex: '#E5972B' },
  { name: 'Spiced Pumpkin', hex: '#CE6F2D' },
  { name: 'Honeycomb', hex: '#DEA93D' },
  { name: 'Saffron Thread', hex: '#D99B26' },
  { name: 'Raw Ochre', hex: '#C79238' },
  { name: 'Mustard Seed', hex: '#B88A2D' },
  { name: 'Amber Resin', hex: '#A87028' },
  { name: 'Caramel Glaze', hex: '#B57A45' },
  { name: 'Warm Apricot', hex: '#E79B66' },
  { name: 'Cantaloupe', hex: '#EAA772' },

  // Yellows & Chartreuse
  { name: 'Buttercream', hex: '#F3E5A8' },
  { name: 'Vanilla Custard', hex: '#F1DC8B' },
  { name: 'Lemon Curd', hex: '#F1D94C' },
  { name: 'Sunbeam Yellow', hex: '#F0D72C' },
  { name: 'Dandelion', hex: '#E5C335' },
  { name: 'Chamomile', hex: '#E2C96B' },
  { name: 'Warm Straw', hex: '#D5C077' },
  { name: 'Yuzu Zest', hex: '#D9D845' },
  { name: 'Pear Skin', hex: '#BFC44B' },
  { name: 'Chartreuse Leaf', hex: '#A6B83E' },
  { name: 'Lichen Moss', hex: '#98A45B' },

  // Greens, Olives & Sages
  { name: 'Pistachio Gelato', hex: '#C2D49C' },
  { name: 'Matcha Cream', hex: '#B3C68A' },
  { name: 'Ceremonial Matcha', hex: '#89A45A' },
  { name: 'Sage Leaf', hex: '#92A88B' },
  { name: 'Eucalyptus Mist', hex: '#84A396' },
  { name: 'Celadon Glaze', hex: '#9BB5A6' },
  { name: 'Meadow Grass', hex: '#6E9F4A' },
  { name: 'Fern Frond', hex: '#548748' },
  { name: 'Basil Leaf', hex: '#4B7843' },
  { name: 'Olive Grove', hex: '#757B42' },
  { name: 'Artichoke', hex: '#6D7652' },
  { name: 'Mossy Stone', hex: '#5C6949' },
  { name: 'Forest Pine', hex: '#375D42' },
  { name: 'Deep Cypress', hex: '#2D4C3B' },
  { name: 'Jade Canopy', hex: '#3A7C62' },
  { name: 'Emerald Lagoon', hex: '#26846D' },
  { name: 'Viridian Wash', hex: '#2F6F5E' },

  // Teals, Aquas & Cyans
  { name: 'Seafoam Glass', hex: '#A6D0C8' },
  { name: 'Glacier Mint', hex: '#8AC2BE' },
  { name: 'Robin Egg', hex: '#7EBAC4' },
  { name: 'Poolside Aqua', hex: '#54A7B3' },
  { name: 'Turquoise Tile', hex: '#2D8F9E' },
  { name: 'Peacock Teal', hex: '#1F7284' },
  { name: 'Aegean Deep', hex: '#1E5B70' },
  { name: 'Harbor Petrol', hex: '#2B5361' },
  { name: 'Nordic Fjord', hex: '#4A6E7A' },
  { name: 'Slate Teal', hex: '#597C84' },

  // Blues & Indigos
  { name: 'Powder Sky', hex: '#B8D0E6' },
  { name: 'Cerulean Mist', hex: '#8FB4D8' },
  { name: 'Cornflower', hex: '#6B92CE' },
  { name: 'French Denim', hex: '#5678A8' },
  { name: 'Coastal Cobalt', hex: '#3862A8' },
  { name: 'Lapis Studio', hex: '#294CA0' },
  { name: 'Ultramarine Wash', hex: '#374FA8' },
  { name: 'Prussian Dusk', hex: '#244166' },
  { name: 'Midnight Navy', hex: '#223152' },
  { name: 'Stormy Sea', hex: '#445C75' },
  { name: 'Bluebell Fog', hex: '#7A8FB5' },
  { name: 'Delft Porcelain', hex: '#436998' },

  // Violets, Lavenders & Plums
  { name: 'Lilac Whisper', hex: '#D4C5DF' },
  { name: 'Periwinkle Fog', hex: '#9DA5D2' },
  { name: 'Wisteria', hex: '#A992C6' },
  { name: 'Lavender Clay', hex: '#9A84AD' },
  { name: 'Iris Petal', hex: '#7766A8' },
  { name: 'Amethyst Wash', hex: '#785096' },
  { name: 'Royal Violet', hex: '#5D3C89' },
  { name: 'Damson Plum', hex: '#633963' },
  { name: 'Aubergine', hex: '#48294A' },
  { name: 'Heather Mauve', hex: '#8F6A86' },
  { name: 'Orchid Dusk', hex: '#A86E98' },
  { name: 'Thistle Gray', hex: '#7E7185' },

  // Browns, Umbers & Espresso
  { name: 'Latte Foam', hex: '#C4A586' },
  { name: 'Warm Sandbar', hex: '#B5916E' },
  { name: 'Toffee Crunch', hex: '#A6754B' },
  { name: 'Cinnamon Bark', hex: '#8E5A38' },
  { name: 'Saddle Leather', hex: '#7E4D31' },
  { name: 'Chestnut Shell', hex: '#6B3E2B' },
  { name: 'Walnut Stain', hex: '#5D4030' },
  { name: 'Roasted Cocoa', hex: '#4F3428' },
  { name: 'Espresso Bean', hex: '#3A2820' },
  { name: 'Raw Umber', hex: '#6A5643' },
  { name: 'Hazel Twig', hex: '#876F54' },
  { name: 'Mocha Mist', hex: '#937864' },
  { name: 'Mahogany', hex: '#632F2A' },
  { name: 'Smoky Cocoa', hex: '#5B4942' },
  { name: 'Sepia Ink', hex: '#4E3F35' },
] as const;

type OKLab3 = readonly [number, number, number];

function srgbByteToLinear(c8: number): number {
  const v = c8 / 255;
  return v > 0.04045 ? Math.pow((v + 0.055) / 1.055, 2.4) : v / 12.92;
}

function hexToOKLab(hex: string): OKLab3 {
  const clean = hex.trim().replace(/^#/, '');
  const r = srgbByteToLinear(parseInt(clean.slice(0, 2), 16) || 0);
  const g = srgbByteToLinear(parseInt(clean.slice(2, 4), 16) || 0);
  const b = srgbByteToLinear(parseInt(clean.slice(4, 6), 16) || 0);

  const X = 0.4124564 * r + 0.3575761 * g + 0.1804375 * b;
  const Y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const Z = 0.0193339 * r + 0.119192 * g + 0.9503041 * b;

  const l = Math.cbrt(0.819022437996703 * X + 0.3619062600528904 * Y - 0.1288737815209879 * Z);
  const m = Math.cbrt(0.0329836539323885 * X + 0.9292868615863434 * Y + 0.0361446663506424 * Z);
  const s = Math.cbrt(0.0481771893596242 * X + 0.2642395317527308 * Y + 0.6335478284694309 * Z);

  return [
    0.210454268309314 * l + 0.7936177747023054 * m - 0.0040720430116193 * s,
    1.9779985324311684 * l - 2.4285922420485799 * m + 0.450593709617411 * s,
    0.0259040424655478 * l + 0.7827717124575296 * m - 0.8086757549230774 * s,
  ];
}

interface IndexedStudioColor extends NamedStudioColor {
  readonly oklab: OKLab3;
}

const INDEXED_COLORS: readonly IndexedStudioColor[] = STUDIO_COLOR_NAMES.map((entry) => ({
  ...entry,
  oklab: hexToOKLab(entry.hex),
}));

/**
 * Returns the nearest curated studio color name in perceptual OKLab space.
 */
export function getNearestColorName(hex: string): NamedStudioColor {
  const target = hexToOKLab(hex);
  let best = INDEXED_COLORS[0];
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (let i = 0; i < INDEXED_COLORS.length; i++) {
    const c = INDEXED_COLORS[i];
    const dL = c.oklab[0] - target[0];
    const da = c.oklab[1] - target[1];
    const db = c.oklab[2] - target[2];
    const distSq = dL * dL + da * da + db * db;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = c;
    }
  }

  return { name: best.name, hex: best.hex };
}
