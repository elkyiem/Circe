import { Store } from "@tanstack/store";
import { z } from "zod";

interface EmbeddingEntry {
  vec: Float32Array;
  model: string;
}

interface EmbeddingState {
  readonly byId: Map<string, EmbeddingEntry>;
}

const store = new Store<EmbeddingState>({
  byId: new Map(),
});

const OneRowSchema = z.object({
  id: z.string(),
  embedding: z.array(z.number()).nullable().catch(null),
  embeddingModel: z.string().nullable().catch(null),
});

/** The vector the index holds now. Where the main process builds vectors, a copy kept here goes stale. */
export async function readEmbedding(
  id: string,
): Promise<EmbeddingEntry | undefined> {
  const row = OneRowSchema.parse(
    await window.pond.query("saves.getEmbedding", { id }),
  );
  if (!row.embedding || !row.embeddingModel) return undefined;
  return {
    vec: Float32Array.from(row.embedding),
    model: row.embeddingModel,
  };
}

export async function embeddingFor(
  id: string,
): Promise<EmbeddingEntry | undefined> {
  const cached = store.state.byId.get(id);
  if (cached) return cached;
  const entry = await readEmbedding(id);
  if (!entry) return undefined;
  store.setState((s) => {
    const byId = new Map(s.byId);
    byId.set(id, entry);
    return { byId };
  });
  return entry;
}

/** Resolves to the input fingerprint the main process recorded, or null when the text changed while the vector was built. */
export async function setEmbedding(
  id: string,
  vec: Float32Array,
  model: string,
  input: string | null,
  /** The fingerprint read with the text, so the Library can keep the vector for other computers. */
  content: string | null = null,
): Promise<string | null> {
  /** A failed write reaches the sweep, which runs in the host's own window and records it. */
  const result = await window.pond.query("saves.setEmbedding", {
    id,
    embedding: Array.from(vec),
    embeddingModel: model,
    embeddingInput: input,
    content,
  });
  if (!result.ok) throw new Error("The vector wasn't saved.");
  store.setState((s) => {
    const byId = new Map(s.byId);
    byId.set(id, { vec, model });
    return { byId };
  });
  return result.embeddingInput;
}

export function clearEmbeddings(ids?: ReadonlyArray<string>): number {
  if (ids && ids.length > 0) {
    let count = 0;
    store.setState((s) => {
      const byId = new Map(s.byId);
      for (const id of ids) if (byId.delete(id)) count++;
      return count === 0 ? s : { byId };
    });
    return count;
  }
  const count = store.state.byId.size;
  if (count === 0) return 0;
  store.setState(() => ({ byId: new Map() }));
  return count;
}
