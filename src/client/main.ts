// The page's entry: every part is loaded, then the game starts.
import { uiScale } from './hud.ts';
import { connect } from './connection.ts';
import { startProbe } from './probe.ts';
import { my, scene } from './state.ts';
import { send } from './controls.ts';
import { setupLobby } from './title.ts';
import './zoom.ts';
import './page.ts';
import './panel.ts';
import './windows.ts';
import './menu.ts';
import './parts.ts';
import './bag.ts';
import './statwindow.ts';
import './skillwindow.ts';
import './quests.ts';
import './events.ts';
import './keyboard.ts';
import './shops.ts';
import './friends.ts';
import './scrollwindow.ts';
import './special.ts';
import './chat.ts';
import './guild.ts';
import './board.ts';
import './swap.ts';
import './macrowindow.ts';
import './market.ts';
import './messenger.ts';
import './minigames.ts';
import './stalls.ts';
import './settings.ts';
import './cashshop.ts';
import './adminwindow.ts';
import './notices.ts';

uiScale();
addEventListener('resize', uiScale);

connect();

// On a local server with the probe on, tests and tools can read and drive this page.
void startProbe({
  scene,
  send,
  connected: () => my.socket?.readyState === WebSocket.OPEN,
  game: () => ({ hello: my.hello, roster: my.roster, field: my.field, stats: my.stats }),
});

// Everything the login screens and windows use is defined by now.
void setupLobby();
