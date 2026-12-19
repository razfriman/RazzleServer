// Integer-pixel layers keep the hair, feet and sword independent during a swing.
type Pen = CanvasRenderingContext2D;
const ink = '#372238';
// Cache the finite set of sprite layers at their native pixel size. A draw
// then needs one nearest-neighbour blit, including at fractional zoom.
const layers = new Map<string, HTMLCanvasElement>();
function stamp(c: Pen, rows: string[], palette: Record<string, string>, x: number, y: number) {
  const key = rows.join('/') + Object.values(palette).join('');
  let tile = layers.get(key);
  if (!tile) {
    tile = document.createElement('canvas');
    tile.width = Math.max(...rows.map((r) => r.length));
    tile.height = rows.length;
    const ink = tile.getContext('2d')!;
    rows.forEach((row, i) => {
      for (let j = 0; j < row.length; j++) {
        const color = palette[row[j]!];
        if (color) {
          ink.fillStyle = color;
          ink.fillRect(j, i, 1, 1);
        }
      }
    });
    layers.set(key, tile);
  }
  c.imageSmoothingEnabled = false;
  c.drawImage(tile, x, y);
}
const head = [
  '       ##   ##       ',
  '     ##hh###h###     ',
  '   ##hmmmmhhmmhh#    ',
  '  #hmmlmmmmmmlmmh##  ',
  ' #hmllmmmllmmmlmmhh# ',
  ' #hmmmlmmmlmmmmmmmh# ',
  ' #hmmmmmmhmmmhmmhmh# ',
  '#hhmmhmhhshmmshmmhh# ',
  ' #hmhmhsffshhffshhh# ',
  ' #hhmhsffffsffffsh#  ',
  '  #hhff###fffff###   ',
  '  #sf#ff#wfffff#w#   ',
  '  #sf#ff##fffff###   ',
  '   ##sfp##fffff##p#  ',
  '    #sfppffffffff#   ',
  '     #ssfffrrfff#    ',
  '      ##ssssss##     ',
  '        ######       ',
];
const palettes = [
  ['#683429', '#a6502e', '#e78841', '#2c6491', '#68c6dc'],
  ['#243055', '#3a558a', '#7698bc', '#a82836', '#fd7055'],
  ['#913f36', '#ef9238', '#ffdf77', '#376647', '#83bd4b'],
  ['#4b325b', '#80598a', '#da95b4', '#315557', '#68c880'],
];
export function hero(c: Pen, style: number, left: boolean, step: number, swing: number, npc = false) {
  const [h, m, l, a, b] = palettes[style % palettes.length]!;
  const colors = {
    '#': ink,
    h: h!,
    m: m!,
    l: l!,
    a: a!,
    b: b!,
    s: '#ee9c66',
    f: '#ffddb0',
    r: '#b7533e',
    w: '#fff',
    p: '#ff9a80',
    g: '#ffc13f',
  };
  c.save();
  if (left) c.scale(-1, 1);
  for (const side of [-1, 1]) {
    stamp(
      c,
      ['#####', '#aaa#', '#hhh##', '#mmlh#', '######'],
      colors,
      side * 3 - 3 + side * step,
      -5 - Math.max(0, step * side),
    );
  }
  stamp(
    c,
    [
      '    #####   ',
      '  ##bbbbb#  ',
      ' #aabbgbba# ',
      ' #ababgbba# ',
      '#s#abaabab# ',
      '#f#hhhggah# ',
      ' ##aabgbaa# ',
      '  ########  ',
    ],
    colors,
    -7,
    -11,
  );
  stamp(
    c,
    ['   ######   ', ' ##rrrrrr## ', '#rggggggggr#', ' #rrrgrrrr# ', '  #rr#####  ', '  ###       '],
    colors,
    -7,
    -13,
  );
  stamp(c, head, colors, -10, -28 - (step ? 1 : 0));
  if (npc) {
    stamp(
      c,
      [
        '       ##       ',
        '      #gg#      ',
        '   ###gbbg###   ',
        '  #bbabbbbaab#  ',
        ' #bbabbbbbbaab# ',
        '#aaabbbgbbbaaaa#',
        '################',
      ],
      colors,
      -9,
      -31,
    );
  }
  c.translate(5, -6);
  if (!npc) {
    c.rotate(swing > 0 ? -0.5 + 2.5 * swing : 0.52);
    stamp(
      c,
      [
        '  #  ',
        ' #w# ',
        ' #wb#',
        ' #wb#',
        ' #wb#',
        ' #wb#',
        ' #wb#',
        ' #wb#',
        ' #bb#',
        '##gg##',
        '#gggg#',
        ' #### ',
        '  #h# ',
        '  ### ',
      ],
      { ...colors, b: '#a5daed' },
      -2,
      -11,
    );
  }
  stamp(c, [' ## ', '#ff#', '#fs#', ' ## '], colors, -2, -1);
  c.restore();
}
const snail = [
  '    #####            ',
  '   #lllll##    #   # ',
  '  #lmmllmmm#  #w# #w#',
  ' #lmhhmmhhm#  ### ###',
  ' #lmhllmhmmh#  #   # ',
  ' #lmhlmmmhmh###gggg# ',
  ' #mmhhllhhmh#gfffffg#',
  '  #hmmmmmmh#gf#fff#f#',
  ' ##hhhhhhh#ggf#fff#f#',
  '#gggggggggggffffrff# ',
  ' #ffffffffffffffff#  ',
  '  ################   ',
];
export function monster(c: Pen, id: number) {
  const [l, m, h] =
    id === 100100
      ? ['#d3f657', '#72b340', '#336750']
      : id === 100101
        ? ['#cef4ff', '#56a0de', '#305690']
        : ['#ffdc7b', '#ee8243', '#a73844'];
  const colors = { '#': ink, l: l!, m: m!, h: h!, w: '#fff', f: '#fff6b2', g: '#e8b751', r: '#b15745' };
  if (id === 100100 || id === 100101 || id === 130101) stamp(c, snail, colors, -10, -12);
  else
    stamp(
      c,
      [
        '    ##    ##    ',
        '   #mm####mm#   ',
        '  #mlllllmmmh#  ',
        ' #mllwllmmmmmh# ',
        ' #mllllllllmmh# ',
        '#mll##llll##mmh#',
        '#mll##llll##mmh#',
        '#mllllllllllmmh#',
        ' #mmmmrrrrmmmh# ',
        '  #hhhhhhhhhh#  ',
        ' #mmh#    #mmh# ',
        '  ###      ###  ',
      ],
      {
        ...colors,
        m: ['#67bc9d', '#ba89df', '#80bcea', '#ff8c6b'][id % 4]!,
        l: ['#adf28b', '#edc2ff', '#a3e8fc', '#ffcb90'][id % 4]!,
      },
      -8,
      -12,
    );
}
export function treasure(c: Pen, item: number) {
  const palette = { '#': ink, g: '#ffb20d', w: '#fff7b2', r: '#f25635', b: '#bd6b22' };
  stamp(
    c,
    item
      ? [
          '   ###   ',
          '  #bbb#  ',
          '   #w#   ',
          '  #www#  ',
          ' #wwrrr# ',
          ' #wrrrr# ',
          ' #wrrrr# ',
          '  #####  ',
        ]
      : ['  ####  ', ' #wwgg# ', '#wwgggb#', '#wgwwgb#', '#wggggb#', '#gggggb#', ' #bbbb# ', '  ####  '],
    palette,
    -4,
    -9,
  );
}
