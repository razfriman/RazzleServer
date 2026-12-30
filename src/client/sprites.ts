// Integer-pixel layers keep the hair, feet and sword independent during a swing.
type Pen = CanvasRenderingContext2D;
const ink = '#372238';
// Cache the finite set of sprite layers at their native pixel size. A draw
// then needs one nearest-neighbour blit, including at fractional zoom.
const layers = new WeakMap<string[], Map<Palette, HTMLCanvasElement>>();
type Palette = Record<string, string>;
/** Both the rows and the palette must be ones that last: they are the cache's keys. */
function stamp(c: Pen, rows: string[], palette: Palette, x: number, y: number) {
  let tinted = layers.get(rows);
  if (!tinted) layers.set(rows, (tinted = new Map()));
  let tile = tinted.get(palette);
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
    tinted.set(palette, tile);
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
const foot = ['#####', '#aaa#', '#hhh##', '#mmlh#', '######'];
const coat = [
  '    #####   ',
  '  ##bbbbb#  ',
  ' #aabbgbba# ',
  ' #ababgbba# ',
  '#s#abaabab# ',
  '#f#hhhggah# ',
  ' ##aabgbaa# ',
  '  ########  ',
];
const trim = [
  '   ######   ',
  ' ##rrrrrr## ',
  '#rggggggggr#',
  ' #rrrgrrrr# ',
  '  #rr#####  ',
  '  ###       ',
];
const hat = [
  '       ##       ',
  '      #gg#      ',
  '   ###gbbg###   ',
  '  #bbabbbbaab#  ',
  ' #bbabbbbbbaab# ',
  '#aaabbbgbbbaaaa#',
  '################',
];
const sword = [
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
];
const hand = [' ## ', '#ff#', '#fs#', ' ## '];
const blob = [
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
];
const sack = [
  '   ###   ',
  '  #bbb#  ',
  '   #w#   ',
  '  #www#  ',
  ' #wwrrr# ',
  ' #wrrrr# ',
  ' #wrrrr# ',
  '  #####  ',
];
const coin = [
  '  ####  ',
  ' #wwgg# ',
  '#wwgggb#',
  '#wgwwgb#',
  '#wggggb#',
  '#gggggb#',
  ' #bbbb# ',
  '  ####  ',
];
/** Each style's colours, and its sword's. */
const heroes = palettes.map(([h, m, l, a, b]) => {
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
  return { colors, blade: { ...colors, b: '#a5daed' } };
});
export function hero(c: Pen, style: number, left: boolean, step: number, swing: number, npc = false) {
  const { colors, blade } = heroes[style % heroes.length]!;
  c.save();
  if (left) c.scale(-1, 1);
  for (const side of [-1, 1]) {
    stamp(c, foot, colors, side * 3 - 3 + side * step, -5 - Math.max(0, step * side));
  }
  stamp(c, coat, colors, -7, -11);
  stamp(c, trim, colors, -7, -13);
  stamp(c, head, colors, -10, -28 - (step ? 1 : 0));
  if (npc) {
    stamp(c, hat, colors, -9, -31);
  }
  c.translate(5, -6);
  if (!npc) {
    c.rotate(swing > 0 ? -0.5 + 2.5 * swing : 0.52);
    stamp(c, sword, blade, -2, -11);
  }
  stamp(c, hand, colors, -2, -1);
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
const shells: Record<number, Palette> = {
  100100: shell('#d3f657', '#72b340', '#336750'),
  100101: shell('#cef4ff', '#56a0de', '#305690'),
  130101: shell('#ffdc7b', '#ee8243', '#a73844'),
};
function shell(l: string, m: string, h: string): Palette {
  return { '#': ink, l, m, h, w: '#fff', f: '#fff6b2', g: '#e8b751', r: '#b15745' };
}
const blobs = [
  shell('#adf28b', '#67bc9d', '#a73844'),
  shell('#edc2ff', '#ba89df', '#a73844'),
  shell('#a3e8fc', '#80bcea', '#a73844'),
  shell('#ffcb90', '#ff8c6b', '#a73844'),
];
export function monster(c: Pen, id: number) {
  const colors = shells[id];
  if (colors) stamp(c, snail, colors, -10, -12);
  else stamp(c, blob, blobs[id % 4]!, -8, -12);
}
const treasures = { '#': ink, g: '#ffb20d', w: '#fff7b2', r: '#f25635', b: '#bd6b22' };
export function treasure(c: Pen, item: number) {
  stamp(c, item ? sack : coin, treasures, -4, -9);
}

// Small companions for worlds without pet frames. Use the same cached layers
// for the lead pet's portrait and for each follower in the field.
const ears = [
  ['  ##        ##', '  #h##    ##h#', '  #hph####hph#', '  #hpllllllph#', '  #lllhhhllll#'],
  [
    '    ########',
    '  ##ddllllld##',
    ' #dddhlllllhdd#',
    '#dddhlhhhhhlddd#',
    '#dd#llhhhhll#dd#',
    '#d#llllllllll#d#',
    ' #            #',
  ],
  [
    '    ##    ##',
    '   #lh#  #hl#',
    '   #lp#  #pl#',
    '   #lp#  #pl#',
    '   #hp####ph#',
    '   #hllllllh#',
    '  #lllhhhllll#',
  ],
];
const paws = [
  '  #lhhhhhhhhl#',
  ' #lhhhhhhhhhhl#',
  ' #hh##hhhh##hh#',
  ' #hl#wllllw#lh#',
  ' #pp##wwww##pp#',
  '  #hwww##wwwh#',
  '   #wwwwwwww#',
  '    #tttytt#',
  '    #hlwwwlh#',
  '   #llhwwhll#',
  '   #www##www#',
  '    ###  ###',
];
const coats = [
  { h: '#bc7554', l: '#f9bf7c', d: '#904732', t: '#398979' },
  { h: '#cb864c', l: '#f2bb73', d: '#824739', t: '#428ec9' },
  { h: '#fc9fbb', l: '#ffd7e5', d: '#db728f', t: '#9067be' },
  { h: '#8598b0', l: '#becfdb', d: '#586688', t: '#e57561' },
].map((coat) => ({ ...coat, '#': ink, p: '#ff8f97', w: '#fff9e0', y: '#ffce38' }));
export function petSprite(c: Pen, id: number, x: number, y: number, scale = 2, left = true) {
  const index = Math.abs(id - 5000000);
  const top = ears[index % 3]!,
    coat = coats[index % coats.length]!;
  c.save();
  c.translate(Math.round(x), Math.round(y));
  c.scale(left ? scale : -scale, scale);
  stamp(c, paws, coat, -8, -paws.length);
  stamp(c, top, coat, -8, -paws.length - top.length + 1);
  c.restore();
}
