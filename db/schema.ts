import {sqliteTable,text,integer,index} from 'drizzle-orm/sqlite-core';
export const jobs=sqliteTable('jobs',{
 id:text('id').primaryKey(),owner:text('owner').notNull(),status:text('status').notNull(),
 day:text('day').notNull(),units:integer('units').notNull(),created:integer('created').notNull(),updated:integer('updated').notNull(),
 lease:text('lease').notNull().default(''),leaseUntil:integer('lease_until').notNull().default(0),document:text('document').notNull()
},t=>[index('jobs_owner').on(t.owner),index('jobs_day').on(t.day)]);
