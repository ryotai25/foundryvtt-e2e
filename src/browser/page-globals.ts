/**
 * The part of Foundry's client API that this tool calls. Functions passed to `page.evaluate` are
 * sent as source text, so they reach it through `globalThis` with this type.
 */
export interface FoundryGlobals {
  readonly game?: {
    readonly ready?: boolean;
    readonly modules: { get(id: string): { readonly active: boolean } | undefined };
    readonly users: {
      getName(name: string):
        | {
            readonly role: number;
            update(changes: { readonly role: number }): Promise<unknown>;
          }
        | undefined;
      readonly documentClass: {
        create(data: { readonly name: string; readonly role: number }): Promise<unknown>;
      };
    };
    readonly settings: {
      get(namespace: string, key: string): unknown;
      set(namespace: string, key: string, value: unknown): Promise<unknown>;
    };
  };
  readonly ui?: {
    readonly notifications?: null | {
      notify(
        message: unknown,
        ...rest: readonly unknown[]
      ): { readonly message?: unknown } | undefined;
    };
  };
}
