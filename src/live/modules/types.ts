import type { LiveData, Snapshot } from '../snapshot';

/**
 * One connected part of the shop. These files only read: they turn the answer of one server function
 * into the stores of the screens. They must not import engine.ts or account.ts (the engine imports
 * them); the work a person does goes in src/live/actions.
 */
export interface LiveModule<T = unknown> {
  name: string;
  /** Screens it opens: on a counter, and on the owner's or a manager's own login. */
  counter: readonly string[];
  office: readonly string[];
  /** Server function without arguments that answers with the data of this module as JSON. */
  fn: string;
  /** Loaded with the shop and kept on the device for work without internet, not only when its screen opens. */
  always?: boolean;
  /** Fills the module's own store. What it returns is laid over the shared state (useData). */
  fill: (data: T, snapshot: Snapshot, state: LiveData) => Partial<LiveData> | void;
}
