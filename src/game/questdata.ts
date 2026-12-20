// The shape of v55's quests as the data step writes them to Quests.cache,
// read from the client's Quest.wz: QuestInfo (names and journal text), Check
// (what starting and finishing need), Act (what starting and finishing do)
// and Say (what the NPC says).

/** What starting (index 0) or finishing (index 1) a quest needs. */
export interface QuestCheck {
  npc?: number;
  lvmin?: number;
  lvmax?: number;
  /** Jobs allowed, by exact job ID. */
  jobs?: number[];
  /** Other quests and the state each must be in: 0 not started, 1 started, 2 done. */
  quests?: [number, number][];
  /** Items to hold, and how many. */
  items?: [number, number][];
  /** Monsters to defeat after starting, and how many. */
  mobs?: [number, number][];
  /** Minimum fame. */
  fame?: number;
  /** Minutes before a finished quest may be taken again. */
  interval?: number;
  /** Pets one of which must be out. */
  pets?: number[];
  tameness?: number;
  /** Skills that must be learned (or, with false, not). */
  skills?: [number, boolean][];
  /** Maps where entering finishes the quest. */
  fieldEnter?: number[];
  /** The client's name for a scripted start or finish. */
  script?: string;
  /** Starts by itself once its needs are met. */
  auto?: boolean;
}

export interface QuestPrize {
  id: number;
  /** Negative to take items away. */
  count: number;
  /** -1: the player chooses one of these; above 0: one is picked at random by weight. */
  prop?: number;
  /** 0 for men, 1 for women, 2 or unset for both. */
  gender?: number;
  /** A bit per job family: 1 beginner, 2 warrior, 4 magician, 8 bowman, 16 thief, 32 pirate. */
  job?: number;
  /** Minutes until the item expires. */
  period?: number;
}

/** What starting (index 0) or finishing (index 1) a quest does. */
export interface QuestAct {
  exp?: number;
  meso?: number;
  fame?: number;
  items?: QuestPrize[];
  /** A quest that follows straight on. */
  next?: number;
  skills?: { id: number; level: number; master: number; jobs: number[] }[];
  /** Other quests set to a state. */
  quests?: [number, number][];
  /** A buff, as from using this item. */
  buff?: number;
  message?: string;
  pettameness?: number;
}

/** What the NPC says when starting (index 0) or finishing (index 1). */
export interface QuestSay {
  pages: string[];
  /** The last page asks the player to accept. */
  ask?: boolean;
  yes?: string[];
  no?: string[];
  /** Why the player cannot go on yet, by what is missing. */
  stop?: { item?: string[]; mob?: string[]; npc?: string[]; quest?: string[]; other?: string[] };
  /** For a player who lost the quest's item. */
  lost?: string[];
}

export interface QuestData {
  id: number;
  name: string;
  /** The quest line it belongs to. */
  parent?: string;
  /** The journal's region: 10 Maple Island, 20 Victoria, 30 Ossyria and so on. */
  area?: number;
  order?: number;
  /** Journal text: before starting, while under way, and once done. */
  text: [string, string, string];
  check: [QuestCheck, QuestCheck];
  act: [QuestAct, QuestAct];
  say: [QuestSay, QuestSay];
}
