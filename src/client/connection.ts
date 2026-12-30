// The connection: what arrives, and getting back after losing it.
import type { Event as Message } from '../browser/messages.ts';
import { desk, keymap, ledger, lobby, macros, my, scene, weather, wire } from './state.ts';
import { button, content, dialog, el, game, home, log, node, say } from './page.ts';
import { lobbyRoster, quickPlay, signInAgain } from './title.ts';
import { enteredField, reset, send } from './controls.ts';
import { timers } from './hud.ts';
import { close, panel } from './panel.ts';
import { Predictor } from './predict.ts';
import { music, sfx } from './sound.ts';
import { refreshDock } from './keyboard.ts';
import { receiveRecords } from './market.ts';
import { receiveAchievements } from './achievements.ts';
import { receiveMail } from './mail.ts';
import { openWindow, refreshWindows, signature, signatures, update } from './windows.ts';
import { announce, clock, ticker } from './notices.ts';
import { faces } from './faces.ts';
import { community, profileWindow } from './friends.ts';
import { chatNames, shout } from './chat.ts';
import { closeTrade, openTrade } from './shops.ts';
import { dialogue } from './menu.ts';
import { adminState, found } from './adminwindow.ts';
import { weatherNote } from './special.ts';
import { carnival, coconutBar, quizCard, snowballBar } from './events.ts';
import { board } from './board.ts';
import { record } from './probe.ts';

/** How long to keep trying. */
const giveUp = 5 * 60000;

// A dropped connection is tried again by itself. The server keeps the player
// in the game for a while, and the ticket it gave picks that game up where it
// was; after that, or if the server restarted, the page signs in again and
// enters with the same character.

function receive(msg: Message) {
  switch (msg.type) {
    case 'hello':
      // The server was updated while this page was open: get the page that goes with it.
      if (my.hello && my.hello.build !== msg.build) return reload();
      my.hello = msg;
      el('status').classList.add('online');
      el('server').textContent = msg.world + '  ·  Online';
      el('bt-register').hidden = !msg.register;
      welcomeBack();
      break;
    case 'ticket':
      my.ticket = msg.ticket;
      break;
    case 'expired':
      my.ticket = '';
      signInAgain();
      break;
    case 'error':
      my.pendingCreate = false;
      if (my.rejoin) {
        my.rejoin = undefined;
        offline(msg.text);
        break;
      }
      say(msg.text);
      break;
    case 'roster':
      my.signedIn = true;
      if (my.rejoin) {
        // Back after a lost game: straight in with the same character, if it is still there.
        const { id, channel: ch } = my.rejoin;
        my.rejoin = undefined;
        if (msg.characters.some((c) => c.id === id)) {
          my.roster = msg;
          my.channel = ch;
          send({ type: 'enter', id, channel: my.channel });
          break;
        }
      }
      my.ticket = '';
      my.playing = undefined;
      my.predictor = scene.predictor = undefined;
      timers.set([], []);
      if (my.modal === 'offline') close();
      home.hidden = false;
      game.hidden = true;
      scene.stop();
      my.field = undefined;
      desk.closeAll();
      my.pending = undefined;
      reset();
      my.stats = undefined;
      receiveAchievements();
      receiveMail();
      receiveRecords();
      my.roster = msg;
      el('log').replaceChildren();
      if (my.pendingCreate && msg.characters.length) {
        my.pendingCreate = false;
        send({ type: 'enter', id: msg.characters.at(-1)!.id, channel: my.channel });
      } else {
        close();
        lobby.start();
        lobbyRoster();
      }
      break;
    case 'field':
      if (!msg.revision) {
        my.modal = '';
        close();
      }
      home.hidden = true;
      game.hidden = false;
      lobby.stop();
      wire.reset();
      my.playing = { id: msg.self, channel: msg.channel - 1 };
      my.predictor = scene.predictor = new Predictor(
        msg.lines,
        msg.ladders,
        msg.walls.map(([x, y1, y2]) => ({ x, y1, y2 })),
        my.predictor?.last,
      );
      // Everyone arrives standing; a key still held walks on.
      my.direction = my.vertical = 0;
      el('toast').textContent = '';
      // Entering from the roster plays the client's game-in chime.
      if (!my.field) sfx('Game/GameIn');
      if (my.field?.self !== msg.self) {
        keymap.load(String(msg.self));
        macros.load(String(msg.self));
        my.keyVersion++;
        refreshDock();
      }
      my.field = msg;
      scene.open(msg);
      enteredField();
      if (msg.revision) break;
      el('place').textContent = msg.name;
      el('channel').textContent = my.hello!.world + ' · Channel ' + msg.channel;
      const touch = matchMedia('(pointer:coarse)').matches;
      if (msg.id === 180000000) say(touch ? 'Tap Talk to meet KIN.' : 'Talk to KIN on the right · E');
      if (msg.id === 40000)
        say(touch ? 'Move right and hold Attack.' : 'Move right · X to attack · Z to loot');
      break;
    case 'frame': {
      const frame = wire.expand(msg);
      if (msg.y) my.predictor?.correct(msg.y, performance.now());
      scene.update(frame);
      const me = frame.players.find((p) => p.id === my.field?.self);
      if (me && (me.act === 'dead') !== my.dead) {
        my.dead = me.act === 'dead';
        if (my.dead) sfx('Game/Tombstone');
      }
      if (me && my.looks?.look !== (me.look ?? '')) {
        my.looks = { look: me.look ?? '', style: me.style };
        refreshDock();
        refreshWindows();
      }
      break;
    }
    case 'stats':
      // Fetch art only when the learned skill list changes.
      if (msg.skills !== my.stats?.skills)
        for (const k of msg.skills) if (k.level) scene.prepareSkill(k.id);
      update(msg);
      break;
    case 'pickup':
      scene.pickup(msg.id, msg.by);
      if (msg.by === my.field?.self) sfx('Game/PickUpItem');
      break;
    case 'sound':
      sfx(msg.name);
      break;
    case 'music':
      music(msg.name);
      break;
    case 'clock':
      clock(msg.seconds);
      break;
    case 'npcs':
      if (my.field) my.field.npcs = msg.npcs;
      break;
    case 'stage':
      announce(msg.text ?? (msg.ok ? 'Stage clear!' : 'Not quite. Try again!'));
      break;
    case 'reactors':
      scene.setReactors(msg.list);
      break;
    case 'scrolled':
      scene.scrolled(msg.id, msg.success);
      break;
    case 'face':
      scene.express(msg.id, faces[msg.face - 1]!);
      break;
    case 'petSays':
      scene.petSays(msg.owner, msg.act, msg.text, msg.petId);
      break;
    case 'ship':
      scene.setShip(msg.docked);
      break;
    case 'profile':
      my.profileData = msg;
      signatures.set('profile', signature('profile'));
      if (desk.has('profile')) desk.refresh('profile');
      else desk.show('profile', { build: () => profileWindow(), at: [0.5, 0.3] });
      break;
    case 'summonHit':
      scene.pop(String(msg.damage), '#ffce49', msg.at);
      break;
    case 'pop':
      scene.pop(msg.text, msg.text === 'BLOCK' ? '#9fd8ff' : '#ffffff');
      break;
    case 'mob':
      scene.mobAction(msg);
      break;
    case 'strike':
      scene.strike(msg.id, msg.skill, msg.left, msg.targets);
      break;
    case 'notice':
      log(msg.text);
      if (dialog.open) say(msg.text);
      break;
    case 'timers':
      timers.set(msg.buffs, msg.cooldowns);
      break;
    case 'chat':
      if (msg.id !== undefined) scene.say(msg.id, msg.text);
      if (msg.channel === 'whispered') my.lastWhisper = msg.name;
      log(
        (msg.channel === 'whisper'
          ? 'To ' + msg.name
          : msg.channel === 'whispered'
            ? msg.name + ' whispers'
            : msg.channel
              ? chatNames[msg.channel] + ' · ' + msg.name
              : msg.name) +
          '  ›  ' +
          msg.text,
        msg.channel ? 'c-' + (msg.channel === 'whispered' ? 'whisper' : msg.channel) : '',
      );
      break;
    case 'dialogue':
      closeTrade();
      dialogue(msg);
      break;
    case 'search':
      found(msg);
      break;
    case 'settings':
      adminState.settings = msg;
      refreshWindows('admin');
      break;
    case 'moderation':
      adminState.mod = msg;
      refreshWindows('admin');
      break;
    case 'cash':
      // The catalogue comes only on opening; later answers keep it.
      my.cashData = {
        ...msg,
        tabs: msg.tabs ?? my.cashData?.tabs,
        catalog: msg.catalog ?? my.cashData?.catalog,
      };
      refreshWindows('cash');
      break;
    case 'achievements':
      receiveAchievements(msg.view);
      break;
    case 'mailbox':
      openWindow('mail');
      break;
    case 'mail':
      receiveMail(msg);
      break;
    case 'marketRecords':
      receiveRecords(msg);
      break;
    case 'market':
      my.marketData = msg;
      refreshWindows('market');
      break;
    case 'kicked':
      my.kicked = msg.text;
      break;
    case 'megaphone':
      log(
        (msg.world && msg.channel ? `Ch. ${msg.channel} · ` : '') + msg.text,
        msg.world ? 'c-world' : 'c-mega',
      );
      if (msg.world) shout(msg.text, msg.channel);
      sfx('UI/DlgNotice');
      break;
    case 'weather':
      weather.start(msg.art, msg.float, msg.ms);
      weatherNote(msg.item, msg.text, msg.ms);
      break;
    case 'jukebox':
      if (msg.item) log(`${msg.name} played a congratulatory song.`, 'c-mega');
      break;
    case 'rocks':
      my.rocksView = msg;
      refreshWindows('special');
      break;
    case 'broadcast':
      log('Notice: ' + msg.text);
      announce(msg.text);
      sfx('UI/DlgNotice');
      break;
    case 'ticker':
      ticker(msg.text);
      break;
    case 'quests':
      my.questLog = msg;
      scene.marks = msg.marks;
      refreshWindows();
      break;
    case 'carnival':
      carnival(msg.view);
      break;
    case 'snowball':
      snowballBar(msg.view);
      scene.snowball(msg.view);
      break;
    case 'coconut':
      coconutBar(msg.view);
      scene.coconuts(msg.view?.nuts);
      break;
    case 'quiz':
      quizCard(msg.view);
      break;
    case 'community':
      community(msg);
      break;
    case 'board':
      board(msg);
      break;
    case 'guildRanking':
      my.ranking = msg.guilds;
      refreshWindows('guild');
      break;
    case 'shop':
      my.shopData = msg;
      openTrade('shop');
      break;
    case 'storage':
      my.vaultData = msg;
      openTrade('storage');
      break;
  }
}

export function connect() {
  const ws = (my.socket = new WebSocket(
    (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/play',
  ));
  ws.binaryType = 'arraybuffer';
  ws.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
    // Frames come as bytes, everything else as JSON.
    const msg =
      typeof e.data === 'string'
        ? ledger.read(JSON.parse(e.data) as Message)
        : wire.read(new Uint8Array(e.data as ArrayBuffer));
    record(msg);
    receive(msg);
  };
  ws.onclose = () => {
    el('status').classList.remove('online');
    if (my.kicked) return offline(my.kicked);
    my.lostAt ||= Date.now();
    if (Date.now() - my.lostAt > giveUp) return offline('The server cannot be reached.');
    reset();
    if (my.signedIn && my.modal !== 'offline') {
      desk.closeAll();
      panel('Connection lost', 'offline', false);
      content.append(
        node('p', 'Reconnecting…'),
        button('Reload the page', () => location.reload(), 'link'),
      );
    } else if (!my.signedIn) el('server').textContent = 'Reconnecting…';
    // Soon at first, then every five seconds, not all at the same moment after a restart.
    const wait = Math.min(5000, 400 * 1.7 ** my.attempts++) * (0.8 + Math.random() * 0.4);
    setTimeout(connect, wait);
  };
}

/** The server answers again: take up what was lost. */
function welcomeBack() {
  my.lostAt = my.attempts = 0;
  try {
    // A guest whose page reloaded for an update goes back to the game too.
    const saved = sessionStorage.getItem('razzle.rejoin');
    sessionStorage.removeItem('razzle.rejoin');
    if (saved && !my.signedIn) {
      my.rejoin = JSON.parse(saved) as { id: number; channel: number };
      return quickPlay();
    }
  } catch {
    // Without storage they sign in themselves.
  }
  if (!my.signedIn) return;
  if (my.ticket) send({ type: 'resume', ticket: my.ticket });
  else signInAgain();
}

function reload() {
  try {
    if (my.guest && my.playing) sessionStorage.setItem('razzle.rejoin', JSON.stringify(my.playing));
  } catch {
    // Without storage they sign in themselves.
  }
  location.reload();
}

/** Say the game is over for this page, and why. */
export function offline(why = 'Reconnect to return to your adventure.') {
  reset();
  scene.stop();
  my.signedIn = false;
  panel('Disconnected', 'offline', false);
  content.append(
    node('p', why),
    button('Reconnect', () => location.reload(), 'gold'),
  );
}
