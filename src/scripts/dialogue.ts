export interface Context {
  readonly prefix: string;
  readonly name: string;
  readonly level: number;
  readonly job: number;
  readonly kills: number;
  readonly npc: number;
  readonly script: string;
  readonly map: number;
  flag(key: string): number;
  setFlag(key: string, value: number): void;
  give(id: number, count: number): boolean;
  gainMeso(amount: number): boolean;
  warp(map: number): boolean;
  advance(job: number): boolean;
  /** Whether a quest is finished. */
  done(quest: number): boolean;
}
/** One page of a conversation: 0 words, 1 yes or no, 3 a number, 4 a menu. */
export type Prompt =
  | { type: 0; text: string; next: boolean }
  | { type: 1; text: string }
  | { type: 4; text: string; options: readonly string[] }
  | { type: 3; text: string; min: number; max: number };
export type Script = (ctx: Context) => Generator<Prompt, void, number>;
export const say = (text: string, next = false): Prompt => ({ type: 0, text, next });
export const confirm = (text: string): Prompt => ({ type: 1, text });
export const choose = (text: string, options: readonly string[]): Prompt => ({ type: 4, text, options });
export const numberInput = (text: string, min: number, max: number): Prompt => ({
  type: 3,
  text,
  min,
  max,
});

export class Dialogue {
  private readonly generator: ReturnType<Script>;
  /** Who is talking. */
  readonly npc: number;
  private prompt?: Prompt;
  constructor(ctx: Context, script: Script) {
    this.npc = ctx.npc;
    this.generator = script(ctx);
  }
  /**
   * Answer the page being shown: the option or number chosen, 1 for Yes or OK,
   * and below zero to walk away. Nothing when that ends the conversation.
   */
  reply(answer: number) {
    const { prompt } = this;
    if (!prompt || answer < 0) return;
    if (prompt.type === 4 && answer >= prompt.options.length) return;
    if (prompt.type === 3 && (answer < prompt.min || answer > prompt.max)) return;
    return this.step(prompt.type === 0 ? 1 : prompt.type === 1 ? +(answer === 1) : answer);
  }
  /** The next page, or nothing when the script has finished. */
  step(answer = 0) {
    const result = this.generator.next(answer);
    return result.done ? undefined : (this.prompt = result.value);
  }
}
