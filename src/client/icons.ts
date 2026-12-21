// Pictures for items and skills when the client's own cannot be had: small
// pixel drawings by kind, tinted by id so two potions can be told apart.
const ink = '#372238';
const drawings = {
  potion: [
    '     ####     ',
    '     #bb#     ',
    '     ####     ',
    '     #ww#     ',
    '    ##ww##    ',
    '   #wwwwww#   ',
    '  #wmmmmmmw#  ',
    '  #lmmmmmmm#  ',
    '  #llmmmmmh#  ',
    '  #lmmmmmhh#  ',
    '   #mmmmhh#   ',
    '    ######    ',
  ],
  scroll: [
    '  ##########  ',
    ' #bwwwwwwwwb# ',
    ' ##wwwwwwww## ',
    '  #wmmmmmmw#  ',
    '  #wwwwwwww#  ',
    '  #wmmmmwww#  ',
    '  #wwwwwwww#  ',
    '  #wwwwllww#  ',
    '  #wwwwlhww#  ',
    ' ##wwwwwwww## ',
    ' #bwwwwwwwwb# ',
    '  ##########  ',
  ],
  sword: [
    '          ### ',
    '         #ww# ',
    '        #wsg# ',
    '       #wsg#  ',
    '      #wsg#   ',
    '     #wsg#    ',
    ' ## #wsg#     ',
    ' #m#wsg#      ',
    '  #mmg#       ',
    '  #bmm#       ',
    ' #bb##m#      ',
    ' ###  ##      ',
  ],
  staff: [
    '        ####  ',
    '       #llmm# ',
    '       #lmmh# ',
    '       #mmhh# ',
    '       #####  ',
    '      #b#     ',
    '     #b#      ',
    '    #b#       ',
    '   #b#        ',
    '  #b#         ',
    ' #b#          ',
    ' ##           ',
  ],
  bow: [
    '   #####      ',
    '   #mmmb##    ',
    '   w###mmb#   ',
    '   w  ##mm#   ',
    '   w    #mb#  ',
    '   wwwwww#m## ',
    '   w    #mb#  ',
    '   w  ##mm#   ',
    '   w###mmb#   ',
    '   #mmmb##    ',
    '   #####      ',
  ],
  star: [
    '      ##      ',
    '     #ls#     ',
    '     #lg#     ',
    '  ####lg####  ',
    ' #ssslmmggg#  ',
    '  ##sm##mg##  ',
    '   #sm##mg#   ',
    '   #lsmmgg#   ',
    '  #lsg##sgg#  ',
    '  #s##  ##g#  ',
    '  ##      ##  ',
  ],
  hat: [
    '              ',
    '     ####     ',
    '   ##llmm##   ',
    '  #lllmmmmm#  ',
    '  #llmmmmmh#  ',
    ' #llmmmmmmhh# ',
    ' #bbbbbbbbbb# ',
    '#mmmmmmmmmmmh#',
    '#hhhhhhhhhhhh#',
    ' ############ ',
  ],
  top: [
    '   ###  ###   ',
    '  #mmm##mmm#  ',
    ' #lmmmbbmmmh# ',
    '#llmmmmmmmmhh#',
    '#lm#mmmmmm#hh#',
    ' ###mmmmmm### ',
    '   #lmmmmh#   ',
    '   #lmmmmh#   ',
    '   #lmmmmh#   ',
    '   #bbbbbb#   ',
    '   ########   ',
  ],
  bottom: [
    '   ########   ',
    '   #bbbbbb#   ',
    '   #lmmmmh#   ',
    '   #lmmmmh#   ',
    '   #lm##mh#   ',
    '   #lm##mh#   ',
    '   #lm##mh#   ',
    '   #lm##mh#   ',
    '   #mm##mh#   ',
    '   ########   ',
  ],
  shoes: [
    '              ',
    '    ####      ',
    '    #lm#      ',
    '    #lm####   ',
    '    #lmmm#lm# ',
    '    #lmmmmmm# ',
    '   #lmmmmmmmh#',
    '   #bbbbbbbbb#',
    '    ######### ',
  ],
  glove: [
    '    ## ##     ',
    '   #l##m###   ',
    '   #lm#m#m#   ',
    '   #lm#m#m##  ',
    '   #lmmmmm#m# ',
    ' ###lmmmmmmh# ',
    ' #lmlmmmmmh#  ',
    '  ##mmmmmh#   ',
    '    #bbbb#    ',
    '    #bbbb#    ',
    '    ######    ',
  ],
  shield: [
    '  ##########  ',
    '  #bbbbbbbb#  ',
    '  #blllmmmb#  ',
    '  #bllwwmmb#  ',
    '  #blwwwwmb#  ',
    '  #bmmwwmhb#  ',
    '  #bmmmmhhb#  ',
    '   #bmmhhb#   ',
    '    #bmhb#    ',
    '     #bb#     ',
    '      ##      ',
  ],
  ring: [
    '     ####     ',
    '    #llmh#    ',
    '    #lmmh#    ',
    '     ####     ',
    '    #yyyy#    ',
    '   #y####y#   ',
    '  #y#    #y#  ',
    '  #y#    #b#  ',
    '  #y#    #b#  ',
    '   #y####b#   ',
    '    #bbbb#    ',
    '     ####     ',
  ],
  cape: [
    '    ######    ',
    '   #yybbyy#   ',
    '   #lmmmmh#   ',
    '  #llmmmmhh#  ',
    '  #lmmmmmhh#  ',
    '  #lmmhmmhh#  ',
    ' #llmmhmmmhh# ',
    ' #lmmmhmmmmh# ',
    ' #lmmhhmmmhh# ',
    ' #l##mm##hhh# ',
    '  #  ##  ###  ',
  ],
  sack: [
    '     ####     ',
    '    #lmmh#    ',
    '     #yy#     ',
    '    #lmmh#    ',
    '   #llmmmh#   ',
    '  #llmmmmmh#  ',
    ' #llmmwwmmhh# ',
    ' #llmwwwwmhh# ',
    ' #lmmmwwmmhh# ',
    '  #mmmmmhhh#  ',
    '   ########   ',
  ],
  gift: [
    '   ##    ##   ',
    '  #yy#  #yy#  ',
    '   #yy##yy#   ',
    ' ############ ',
    ' #lmmmyymmmh# ',
    ' #mmmmyymmhh# ',
    ' ############ ',
    '  #lmmyymmh#  ',
    '  #lmmyymmh#  ',
    '  #lmmyymhh#  ',
    '  ##########  ',
  ],
  skill: [
    '      ##      ',
    '     #ww#     ',
    '     #wl#     ',
    '    #wwll#    ',
    ' ####wllm#### ',
    ' #wwwllmmmmh# ',
    '  #llllmmmh#  ',
    '   #llmmmh#   ',
    '   #lmmmmh#   ',
    '  #lmmhhmmh#  ',
    '  #mh#  #hh#  ',
    '  ##      ##  ',
  ],
} satisfies Record<string, string[]>;
type Drawing = keyof typeof drawings;

const gear: Record<number, Drawing> = {
  100: 'hat',
  104: 'top',
  105: 'top',
  106: 'bottom',
  107: 'shoes',
  108: 'glove',
  109: 'shield',
  110: 'cape',
  137: 'staff',
  138: 'staff',
  145: 'bow',
  146: 'bow',
  147: 'star',
  204: 'scroll',
  203: 'scroll',
  206: 'bow',
  207: 'star',
  228: 'scroll',
  229: 'scroll',
};
/** Which drawing stands for an item. */
export function drawingOf(item: number): Drawing {
  const kind = Math.floor(item / 10000);
  return (
    gear[kind] ??
    (kind >= 130 && kind < 170
      ? 'sword'
      : kind >= 101 && kind < 200
        ? 'ring'
        : kind >= 200 && kind < 300
          ? 'potion'
          : kind >= 500
            ? 'gift'
            : 'sack')
  );
}
/** A tint for an id; neighbouring ids get well-separated hues. Red Potion is red, Blue Potion blue. */
const hue = (id: number) => (id === 2000000 ? 2 : id === 2000003 ? 210 : (id * 137.508) % 360);

const made = new Map<string, Promise<string>>();
/** An object URL of the picture that stands in for an item, or a skill. */
export function standIn(id: number, skill = false) {
  const key = (skill ? 's' : 'i') + id;
  let url = made.get(key);
  if (!url) made.set(key, (url = draw(skill ? 'skill' : drawingOf(id), hue(id), skill)));
  return url;
}
function draw(name: Drawing, h: number, tile: boolean) {
  const rows: string[] = drawings[name];
  const canvas = document.createElement('canvas');
  // Two real pixels for each drawn one, on the 32-pixel square the client's icons fill.
  canvas.width = canvas.height = 32;
  const c = canvas.getContext('2d')!;
  if (tile) {
    const back = c.createLinearGradient(0, 0, 0, 32);
    back.addColorStop(0, `hsl(${h + 200} 42% 46%)`);
    back.addColorStop(1, `hsl(${h + 200} 48% 26%)`);
    c.fillStyle = back;
    c.fillRect(0, 0, 32, 32);
  }
  const colors: Record<string, string> = {
    '#': ink,
    l: `hsl(${h} 88% 76%)`,
    m: `hsl(${h} 72% 56%)`,
    h: `hsl(${h} 62% 38%)`,
    w: '#fffdf2',
    s: '#d7e6ee',
    g: '#94a9ba',
    b: '#a0683a',
    y: '#ffc94a',
  };
  const top = 2 * Math.floor((16 - rows.length) / 2);
  rows.forEach((row, y) => {
    [...row].forEach((p, x) => {
      const color = colors[p];
      if (!color) return;
      c.fillStyle = color;
      c.fillRect(2 + x * 2, top + y * 2, 2, 2);
    });
  });
  return new Promise<string>((resolve) =>
    canvas.toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : '')),
  );
}
