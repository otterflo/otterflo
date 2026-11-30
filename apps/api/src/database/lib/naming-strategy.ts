// lodash is CommonJS: a named import fails under the ESM loader the TypeORM
// CLI uses, so destructure the default export.
import lodash from 'lodash';
import { DefaultNamingStrategy, type NamingStrategyInterface, type Table } from 'typeorm';
import { RandomGenerator } from 'typeorm/util/RandomGenerator.js';

const snakeCase = (value: string): string => lodash.snakeCase(value);

// Postgres has a max identifier length of 63 characters
const POSTGRES_MAX_IDENTIFIER_LENGTH = 63;
// To accomodate any prefix, we need to subtract 5 characters
const TYPEORM_MAX_IDENTIFIER_LENGTH = 58;

/** A SQL expression as an identifier: `"type" IN ('user', 'api')` -> `type_in_user_api`. */
function identifier(expression: string): string {
  return expression
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
}

/**
 * snake_case columns and readable constraint names (`pk_`, `fk_`, `uq_`,
 * `idx_`, `chk_`) instead of TypeORM's hashes. Table names come from
 * `@Entity({ name })`, and Better Auth maps its fields to these columns
 * (see `columns` in src/auth/lib/auth.options.ts).
 */
export class SnakeNamingStrategy extends DefaultNamingStrategy implements NamingStrategyInterface {
  tableName(className: string, customName: string): string {
    return customName ? customName : snakeCase(className);
  }

  columnName(propertyName: string, customName: string, embeddedPrefixes: string[]): string {
    return (
      snakeCase(embeddedPrefixes.concat('').join('_')) +
      (customName ? customName : snakeCase(propertyName))
    );
  }

  relationName(propertyName: string): string {
    return snakeCase(propertyName);
  }

  primaryKeyName(tableOrName: Table | string, columnNames: string[]): string {
    // sort incoming column names to avoid issue when ["id", "name"] and ["name", "id"] arrays
    const clonedColumnNames = [...columnNames];
    clonedColumnNames.sort();
    const tableName = this.getTableName(tableOrName);
    const replacedTableName = tableName.replace('.', '_');

    return 'pk_' + this.generateKey(replacedTableName, clonedColumnNames);
  }

  uniqueConstraintName(tableOrName: Table | string, columnNames: string[]): string {
    // sort incoming column names to avoid issue when ["id", "name"] and ["name", "id"] arrays
    const clonedColumnNames = [...columnNames];
    clonedColumnNames.sort();
    const tableName = this.getTableName(tableOrName);
    const replacedTableName = tableName.replace('.', '_');

    return 'uq_' + this.generateKey(replacedTableName, clonedColumnNames);
  }

  relationConstraintName(
    tableOrName: Table | string,
    columnNames: string[],
    where?: string,
  ): string {
    // sort incoming column names to avoid issue when ["id", "name"] and ["name", "id"] arrays
    const clonedColumnNames = [...columnNames];
    clonedColumnNames.sort();
    const tableName = this.getTableName(tableOrName);
    const replacedTableName = tableName.replace('.', '_');
    let key = this.generateKey(replacedTableName, clonedColumnNames);
    if (where) key += `_${where}`;

    const finalizedKey = 'rel_' + key;
    if (finalizedKey.length > POSTGRES_MAX_IDENTIFIER_LENGTH) {
      throw new Error('Relation name is too long ' + finalizedKey);
    }

    return finalizedKey;
  }

  defaultConstraintName(tableOrName: Table | string, columnName: string): string {
    const tableName = this.getTableName(tableOrName);
    const replacedTableName = tableName.replace('.', '_');

    return 'df_' + this.generateKey(replacedTableName, [columnName]);
  }

  foreignKeyName(tableOrName: Table | string, columnNames: string[]): string {
    // sort incoming column names to avoid issue when ["id", "name"] and ["name", "id"] arrays
    const clonedColumnNames = [...columnNames];
    clonedColumnNames.sort();
    const tableName = this.getTableName(tableOrName);
    const replacedTableName = tableName.replace('.', '_');

    const finalizedKey = 'fk_' + this.generateKey(replacedTableName, clonedColumnNames);
    if (finalizedKey.length > POSTGRES_MAX_IDENTIFIER_LENGTH) {
      throw new Error('ForeignKey name is too long ' + finalizedKey);
    }

    return finalizedKey;
  }

  indexName(tableOrName: Table | string, columnNames: string[], where?: string): string {
    // sort incoming column names to avoid issue when ["id", "name"] and ["name", "id"] arrays
    const clonedColumnNames = [...columnNames];
    clonedColumnNames.sort();
    const tableName = this.getTableName(tableOrName);
    const replacedTableName = tableName.replace('.', '_');
    if (where) clonedColumnNames.push(RandomGenerator.sha1(where).slice(0, 26));
    const key = this.generateKey(replacedTableName, clonedColumnNames);

    const finalizedKey = 'idx_' + key;
    if (finalizedKey.length > POSTGRES_MAX_IDENTIFIER_LENGTH) {
      throw new Error('Index name is too long ' + finalizedKey);
    }

    return finalizedKey;
  }

  checkConstraintName(tableOrName: Table | string, expression: string, isEnum?: boolean): string {
    const tableName = this.getTableName(tableOrName);
    const replacedTableName = tableName.replace('.', '_');
    const key = this.generateKey(replacedTableName, [identifier(expression)]);
    const name = 'chk_' + key;

    const finalizedKey = isEnum ? `${name}_enum` : name;
    if (finalizedKey.length > POSTGRES_MAX_IDENTIFIER_LENGTH) {
      throw new Error('Check constraint name is too long ' + finalizedKey);
    }

    return finalizedKey;
  }

  exclusionConstraintName(tableOrName: Table | string, expression: string): string {
    const tableName = this.getTableName(tableOrName);
    const replacedTableName = tableName.replace('.', '_');
    const key = this.generateKey(replacedTableName, [identifier(expression)]);

    const finalizedKey = 'xcl_' + key;
    if (finalizedKey.length > POSTGRES_MAX_IDENTIFIER_LENGTH) {
      throw new Error('Exclusion constraint name is too long ' + finalizedKey);
    }

    return finalizedKey;
  }

  joinColumnName(relationName: string, referencedColumnName: string): string {
    return snakeCase(relationName + '_' + referencedColumnName);
  }

  joinTableName(
    firstTableName: string,
    secondTableName: string,
    firstPropertyName: string,
  ): string {
    return snakeCase(
      firstTableName + '_' + firstPropertyName.replace(/\./gi, '_') + '_' + secondTableName,
    );
  }

  joinTableColumnName(tableName: string, propertyName: string, columnName?: string): string {
    return snakeCase(tableName + '_' + (columnName ? columnName : propertyName));
  }

  classTableInheritanceParentColumnName(
    parentTableName: any,
    parentTableIdPropertyName: any,
  ): string {
    return snakeCase(parentTableName + '_' + parentTableIdPropertyName);
  }

  eagerJoinRelationAlias(alias: string, propertyPath: string): string {
    return alias + '__' + propertyPath.replace('.', '_');
  }

  generateKey(table: string, expressions: string[]): string {
    const key = `${table}_${expressions.join('_')}`;

    if (key.length > TYPEORM_MAX_IDENTIFIER_LENGTH) {
      const shortKey = this.shortenKey(table, expressions);
      return shortKey;
    }

    return key;
  }

  shortenKey(table: string, expressions: string[]): string {
    let shortKey = '';
    let shortTableName = '';

    let isShortened = false;
    const expressionsKey = expressions.join('_');
    for (let i = table.length; i > 0; i--) {
      shortTableName = this.shortenName(table, i);
      shortKey = `${shortTableName}_${expressionsKey}`;

      if (shortKey.length <= TYPEORM_MAX_IDENTIFIER_LENGTH) {
        isShortened = true;
        break;
      }
    }

    if (isShortened) {
      return shortKey;
    }

    for (let i = expressionsKey.length; i > 0; i--) {
      const shortExpressionsKey = this.shortenName(expressionsKey, i);
      shortKey = `${shortTableName}_${shortExpressionsKey}`;

      if (shortKey.length <= TYPEORM_MAX_IDENTIFIER_LENGTH) {
        break;
      }
    }

    return shortKey;
  }

  shortenName(tableName: string, maxLength: number = 6): string {
    const words = tableName.split('_');
    const shortWords = words.map((word) => word.substring(0, maxLength)).join('_');
    return shortWords;
  }
}
