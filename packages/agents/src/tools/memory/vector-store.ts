/** The embedding model of one search and the length of its vectors. */
export interface VectorOperation {
  readonly model: string;
  readonly dimensions: number;
}

/** The vector of one version of a memory record. */
export interface RecordVector {
  readonly memoryId: string;
  readonly version: number;
  readonly embedding: number[];
}

/**
 * Where the vectors of memory records are kept. It works with record ids only: no text, no owner and no
 * visibility rule reach it, and no operation is told which store it is.
 */
export interface VectorStore {
  /** Which of these records have a vector on the operation's model, and for which version. */
  stored(
    operation: VectorOperation,
    memoryIds: readonly string[],
  ): Promise<
    readonly { readonly memoryId: string; readonly version: number }[]
  >;
  /** Saves the vectors; a record's vector replaces its earlier one, whatever its version and model were. */
  upsert(
    operation: VectorOperation,
    vectors: readonly RecordVector[],
  ): Promise<void>;
  /** The records among these closest to the vector, closest first. */
  nearest(
    operation: VectorOperation,
    query: {
      readonly memoryIds: readonly string[];
      readonly vector: readonly number[];
      readonly limit: number;
    },
  ): Promise<readonly { readonly memoryId: string }[]>;
}
