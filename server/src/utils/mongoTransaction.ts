import mongoose, { ClientSession } from 'mongoose';

export interface TransactionExecutionOptions {
  /**
   * When true, throws instead of falling back if MongoDB is a standalone instance
   * without replica-set transaction support. Defaults to false for local dev resilience.
   */
  requireTransaction?: boolean;
}

function isStandaloneReplicaSetError(err: any): boolean {
  const msg = String(err?.message || '');
  return (
    err?.code === 20 ||
    err?.codeName === 'IllegalOperation' ||
    msg.includes('Transaction numbers are only allowed on a replica set member or mongos') ||
    msg.includes('does not support transactions')
  );
}

/**
 * Safely executes database mutations inside a MongoDB multi-document ACID transaction
 * (`session.withTransaction`). Always closes the session in `finally`, and falls back
 * gracefully when running against a standalone non-replica-set local `mongod` unless
 * `requireTransaction: true` is enforced.
 */
export async function runInMongoTransaction<T>(
  work: (session: ClientSession | undefined) => Promise<T>,
  options: TransactionExecutionOptions = {}
): Promise<T> {
  // If database is not connected (e.g., mocked unit tests), execute without opening a socket session
  if (mongoose.connection.readyState !== 1) {
    return work(undefined);
  }

  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (error: any) {
    if (!options.requireTransaction && isStandaloneReplicaSetError(error)) {
      console.warn(
        '[MongoDB Transaction] Replica set unavailable on current MongoDB instance; falling back to un-sessioned atomic writes.'
      );
      return work(undefined);
    }
    throw error;
  } finally {
    await session.endSession().catch(() => {});
  }
}

