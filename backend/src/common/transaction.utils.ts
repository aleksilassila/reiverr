import { TransactionContext } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/sqlite';

declare const transaction: unique symbol;

/**
 * The entity manager of a running transaction. What writes "in the caller's
 * transaction" takes one, so that it cannot be handed an entity manager
 * outside a transaction. What only reads takes an `EntityManager`, for
 * which either will do.
 */
export type Transaction = EntityManager & { readonly [transaction]: true };

/** Runs work in a transaction of the entity manager: the one way to get a `Transaction` */
export function transactional<T>(
  em: EntityManager,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return em.transactional((tx) => work(tx as Transaction));
}

/**
 * Fails inside a transaction, for work that would wait on the one SQLite
 * connection the transaction holds until it ends: queries of an entity
 * manager of its own, or a wait on work that runs them
 */
export function assertOutsideTransaction(action: string): void {
  if (TransactionContext.currentTransactionContext()) {
    throw new Error(`${action} inside a transaction`);
  }
}
