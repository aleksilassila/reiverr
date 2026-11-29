import { EntityManager } from '@mikro-orm/sqlite';
import { Injectable } from '@nestjs/common';
import {
  assertOutsideTransaction,
  Transaction,
} from '../common/transaction.utils.js';
import { Settings } from './settings.entity.js';

/**
 * The settings, a key to a JSON value each. They are read and saved outside
 * transactions; a save that belongs to the transaction of a caller, with
 * the rows and the jobs that follow from the setting, is `saveValueIn`.
 */
@Injectable()
export class SettingsService {
  constructor(private readonly em: EntityManager) {}

  /**
   * Retrieve a setting value by key
   * @param key The setting key
   * @returns The setting value or undefined if not found
   */
  async getValue<TReturn = any>(key: string): Promise<TReturn | undefined> {
    assertOutsideTransaction(`Reading the setting "${key}"`);
    const setting = await this.em.findOne(Settings, { key });
    return setting?.value;
  }

  /**
   * Save or update a setting value for a key
   * @param key The setting key
   * @param value The value to save (will be stored as JSON)
   * @returns The saved setting
   */
  async saveValue<TReturn = any>(
    key: string,
    value: TReturn,
  ): Promise<TReturn> {
    assertOutsideTransaction(`Saving the setting "${key}"`);
    await this.upsert(this.em, key, value);
    return await this.getValue<TReturn>(key);
  }

  /** Like saveValue, in a transaction of the caller */
  async saveValueIn<TReturn = any>(
    tx: Transaction,
    key: string,
    value: TReturn,
  ): Promise<TReturn> {
    await this.upsert(tx, key, value);
    const setting = await tx.findOne(Settings, { key });

    return setting?.value;
  }

  private async upsert(
    em: EntityManager,
    key: string,
    value: unknown,
  ): Promise<void> {
    await em
      .createQueryBuilder(Settings)
      .insert({ key, value, updatedAt: new Date() })
      .onConflict('key')
      .merge()
      .execute();
  }

  async getOrCreateValue<TReturn = any>(
    key: string,
    defaultValue: TReturn,
  ): Promise<TReturn> {
    const existingValue = await this.getValue<TReturn>(key);
    if (existingValue === undefined) {
      return this.saveValue<TReturn>(key, defaultValue);
    }

    // Fields that were added to the defaults after the value was stored
    return isPlainObject(defaultValue) && isPlainObject(existingValue)
      ? { ...defaultValue, ...existingValue }
      : existingValue;
  }

  /**
   * Delete a setting by key
   * @param key The setting key to delete
   */
  async deleteValue(key: string): Promise<void> {
    assertOutsideTransaction(`Deleting the setting "${key}"`);
    await this.em.nativeDelete(Settings, { key });
  }

  /**
   * Get all settings
   * @returns All settings
   */
  async getAllSettings(): Promise<Settings[]> {
    assertOutsideTransaction('Reading the settings');
    return this.em.findAll(Settings);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
