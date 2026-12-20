import { Out } from '../protocol/opcodes.ts';
import { Reader, Writer } from '../protocol/packet.ts';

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
type Prompt =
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
  private readonly npc: number;
  private prompt?: Prompt;
  constructor(ctx: Context, script: Script) {
    this.generator = script(ctx);
    this.npc = ctx.npc;
  }
  reply(r: Reader) {
    const prompt = this.prompt;
    if (!prompt || r.u8() !== prompt.type) return;
    const action = r.u8();
    if (action > 1 || (!action && prompt.type !== 1)) return;
    const answer = prompt.type === 3 || prompt.type === 4 ? r.i32() : action;
    if (prompt.type === 4 && (answer < 0 || answer >= prompt.options.length)) return;
    if (prompt.type === 3 && (answer < prompt.min || answer > prompt.max)) return;
    return this.step(answer);
  }
  step(answer = 0) {
    const result = this.generator.next(answer);
    if (result.done) return;
    const p = (this.prompt = result.value);
    let text = p.text;
    if (p.type === 4)
      text += '\r\n#b' + p.options.map((label, i) => '#L' + i + '#' + label + '#l').join('\r\n') + '#k';
    const w = new Writer(Out.NpcScriptChat).u8(4).i32(this.npc).u8(p.type).string(text);
    if (p.type === 0) w.bool(false).bool(p.next);
    if (p.type === 3) w.i32(p.min).i32(p.min).i32(p.max).i32(0);
    return w;
  }
}
