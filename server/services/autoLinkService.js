import { pool } from '../../db/pool.js';

/**
 * Auto-links existing problems for a user that have no catalog_id (catalog_id IS NULL).
 * Matching precedence:
 * (a) LeetCode slug extracted from problem_url (https://leetcode.com/problems/<slug>/)
 * (b) Exact case-insensitive normalized title match
 *
 * Safety rules:
 * - Never overwrite an existing catalog_id
 * - If linking would violate the partial unique index (user_id, catalog_id), skip and report as conflicting
 * - Returns matched, unmatched, and conflicting counts
 *
 * @param {string} userId - User UUID
 * @param {object} [clientOrPool=pool] - Postgres client or pool
 * @returns {Promise<{userId: string, matched: number, unmatched: number, conflicting: number, total: number, details: Array}>}
 */
export async function autoLinkProblemsForUser(userId, clientOrPool = pool) {
  const { rows: unlinked } = await clientOrPool.query(
    'SELECT id, title, problem_url, catalog_id FROM problems WHERE user_id = $1 AND catalog_id IS NULL ORDER BY created_at ASC',
    [userId]
  );

  let matched = 0;
  let unmatched = 0;
  let conflicting = 0;
  const details = [];

  for (const prob of unlinked) {
    let candidateCatalogId = null;
    let matchMethod = null;

    // (a) Match by slug from problem_url
    if (prob.problem_url && typeof prob.problem_url === 'string') {
      const slugMatch = prob.problem_url.match(/leetcode\.com\/problems\/([^/?#]+)/i);
      if (slugMatch && slugMatch[1]) {
        const slug = slugMatch[1].trim().toLowerCase();
        const { rows: catBySlug } = await clientOrPool.query(
          'SELECT id, title, slug FROM catalog_problems WHERE LOWER(slug) = $1 LIMIT 1',
          [slug]
        );
        if (catBySlug.length > 0) {
          candidateCatalogId = catBySlug[0].id;
          matchMethod = 'slug';
        }
      }
    }

    // (b) Match by exact normalized title if no slug match
    if (!candidateCatalogId && prob.title && typeof prob.title === 'string') {
      const normalizedTitle = prob.title.trim().toLowerCase();
      const { rows: catByTitle } = await clientOrPool.query(
        'SELECT id, title, slug FROM catalog_problems WHERE LOWER(TRIM(title)) = $1 LIMIT 1',
        [normalizedTitle]
      );
      if (catByTitle.length > 0) {
        candidateCatalogId = catByTitle[0].id;
        matchMethod = 'title';
      }
    }

    if (!candidateCatalogId) {
      unmatched++;
      details.push({
        problemId: prob.id,
        title: prob.title,
        status: 'unmatched',
      });
      continue;
    }

    // Check if user already has a library row with this candidateCatalogId (unique conflict check)
    const { rows: existingWithCat } = await clientOrPool.query(
      'SELECT id, title FROM problems WHERE user_id = $1 AND catalog_id = $2 AND id != $3 LIMIT 1',
      [userId, candidateCatalogId, prob.id]
    );

    if (existingWithCat.length > 0) {
      conflicting++;
      details.push({
        problemId: prob.id,
        title: prob.title,
        candidateCatalogId,
        conflictingProblemId: existingWithCat[0].id,
        status: 'conflicting',
        matchMethod,
      });
      continue;
    }

    // Perform safe update guarded by catalog_id IS NULL
    const updateRes = await clientOrPool.query(
      'UPDATE problems SET catalog_id = $1, updated_at = NOW() WHERE id = $2 AND catalog_id IS NULL RETURNING id',
      [candidateCatalogId, prob.id]
    );

    if (updateRes.rows.length > 0) {
      matched++;
      details.push({
        problemId: prob.id,
        title: prob.title,
        catalogId: candidateCatalogId,
        status: 'matched',
        matchMethod,
      });
    } else {
      unmatched++;
    }
  }

  return {
    userId,
    matched,
    unmatched,
    conflicting,
    total: unlinked.length,
    details,
  };
}
