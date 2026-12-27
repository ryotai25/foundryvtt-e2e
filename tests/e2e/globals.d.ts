/** The part of Foundry's client API that these tests use. */
interface Entry {
  readonly id: string;
  readonly name: string;
  readonly visible: boolean;
  update(changes: Readonly<Record<string, unknown>>): Promise<unknown>;
}

interface Collection<Item> {
  readonly size: number;
  get(id: string): Item | undefined;
  getName(name: string): Item | undefined;
}

declare const game: {
  readonly ready: boolean;
  readonly user: { readonly role: number };
  readonly users: Collection<{
    readonly id: string;
    readonly active: boolean;
    update(changes: Readonly<Record<string, unknown>>): Promise<unknown>;
  }>;
  readonly journal: Collection<Entry>;
  readonly scenes: { readonly size: number };
  readonly packs: {
    get(id: string): { getDocuments(): Promise<readonly unknown[]> } | undefined;
  };
  readonly settings: {
    get(namespace: string, key: string): unknown;
    set(namespace: string, key: string, value: unknown): Promise<unknown>;
  };
};
declare const ui: {
  readonly notifications: {
    error(message: string): unknown;
    notify(...args: readonly unknown[]): unknown;
  };
};
declare const JournalEntry: {
  create(data: Readonly<Record<string, unknown>>): Promise<Entry>;
};
