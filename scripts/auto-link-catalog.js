/**
 * CLI Script: Auto-link existing library problems to the LeetCode Problem Catalog
 *
 * Usage:
 *   node scripts/auto-link-catalog.js [optional-user-id]
 */

import dotenv from 'dotenv';
import { pool } from '../db/pool.js';
import { autoLinkProblemsForUser } from '../server/services/autoLinkService.js';

dotenv.config();

async function run() {
  console.log('🔗 Starting LeetCode Problem Catalog Auto-Linking Script...\n');

  const targetUserId = process.argv[2] ? process.argv[2].trim() : null;

  try {
    let users = [];

    if (targetUserId) {
      const { rows } = await pool.query(
        'SELECT id, username FROM users WHERE id = $1',
        [targetUserId]
      );
      if (rows.length === 0) {
        console.error(`❌ User ID ${targetUserId} not found in database.`);
        process.exit(1);
      }
      users = rows;
    } else {
      // Find all users who currently have problems with NULL catalog_id
      const { rows } = await pool.query(
        `SELECT DISTINCT u.id, u.username
         FROM users u
         JOIN problems p ON p.user_id = u.id
         WHERE p.catalog_id IS NULL
         ORDER BY u.username ASC`
      );
      users = rows;
    }

    if (users.length === 0) {
      console.log('✅ No unlinked problems found across any users. All problems already have catalog_id.');
      await pool.end();
      process.exit(0);
    }

    console.log(`Found ${users.length} user(s) with unlinked library problems.\n`);

    let grandMatched = 0;
    let grandUnmatched = 0;
    let grandConflicting = 0;

    for (const u of users) {
      console.log(`Processing user: ${u.username} (${u.id})...`);
      const res = await autoLinkProblemsForUser(u.id, pool);

      console.log(`  -> Total unlinked examined: ${res.total}`);
      console.log(`  -> Matched & Linked:         ${res.matched}`);
      console.log(`  -> Unmatched:                ${res.unmatched}`);
      console.log(`  -> Conflicting (skipped):    ${res.conflicting}`);

      if (res.details.length > 0) {
        for (const item of res.details) {
          if (item.status === 'matched') {
            console.log(`     [LINKED] "${item.title}" via ${item.matchMethod} -> catalog_id ${item.catalogId}`);
          } else if (item.status === 'conflicting') {
            console.log(`     [CONFLICT] "${item.title}" matches catalog_id ${item.candidateCatalogId} but user already has problem ${item.conflictingProblemId}`);
          }
        }
      }
      console.log('');

      grandMatched += res.matched;
      grandUnmatched += res.unmatched;
      grandConflicting += res.conflicting;
    }

    console.log('═══════════════════════════════════════════════════');
    console.log('AUTO-LINKING COMPLETE:');
    console.log(`Total Matched:     ${grandMatched}`);
    console.log(`Total Unmatched:   ${grandUnmatched}`);
    console.log(`Total Conflicting: ${grandConflicting}`);
    console.log('═══════════════════════════════════════════════════\n');

    await pool.end();
    process.exit(0);
  } catch (err) {
    console.error('❌ Auto-linking script failed with error:', err);
    await pool.end().catch(() => {});
    process.exit(1);
  }
}

run();
