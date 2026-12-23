import type { ChunkMatch, SearchHit, SearchResult } from "@ai-agents/contracts";
import { bestStatement, claimOf, contradicts, quoteOf, type Claim } from "./statements.ts";
import { scoreOf, type SearchTuning } from "./tuning.ts";

/** The usual constant of this formula: how much the first positions count above the next ones. */
const RRF = 60;

/** Joins both searches by position, because their numbers cannot be compared: 0.8 of one is not 0.8 of the other. */
const fused = ({ vectorRank, wordRank }: ChunkMatch): number =>
  (vectorRank === undefined ? 0 : 1 / (RRF + vectorRank)) + (wordRank === undefined ? 0 : 1 / (RRF + wordRank));

/** What was found, best first, with what each one says about the question. The same for any tuning. */
export interface Candidate {
  match: ChunkMatch;
  says: string;
  claim: Claim;
}

export function toCandidates(matches: readonly ChunkMatch[], words: readonly { word: string; weight: number }[]): Candidate[] {
  return matches
    // First in one search and second in the other is a frequent tie.
    .toSorted((a, b) => fused(b) - fused(a) || b.similarity + b.coverage - a.similarity - a.coverage)
    .map((match) => {
      const says = bestStatement(match.chunk.text, words);
      return { match, says, claim: claimOf(says) };
    });
}

/** The position decides the order, and the score, whether it is good enough. */
export function toResult(candidates: readonly Candidate[], { tuning, limit }: { tuning: SearchTuning; limit: number }): SearchResult {
  const good = candidates.filter(({ match }) => scoreOf(match, tuning) >= tuning.threshold);

  // Compared with everything that was found: a newer document may say it with other words and get a lower score.
  const newerOf = (old: Candidate): Candidate | undefined =>
    candidates
      .filter(({ match }) => match.chunk.documentId !== old.match.chunk.documentId && match.updatedAt > old.match.updatedAt)
      .filter(({ claim }) => contradicts(old.claim, claim))
      .toSorted((a, b) => (a.match.updatedAt < b.match.updatedAt ? 1 : -1))[0];
  const replaced = new Map(good.flatMap((one) => {
    const newer = newerOf(one);
    return newer === undefined ? [] : [[one, newer] as const];
  }));

  // The newer one takes the place of the old one, and the old one goes last: the agent can explain that it changed.
  const valid = new Set(good.map((one) => latest(one, replaced)));
  const ordered = [...valid, ...replaced.keys()].slice(0, limit);
  return { hits: ordered.map((one) => toHit(one, scoreOf(one.match, tuning), replaced.get(one))), answerable: ordered.length > 0 };
}

/** Each one is more recent than the one before, so it always ends. */
function latest(one: Candidate, replaced: ReadonlyMap<Candidate, Candidate>): Candidate {
  const newer = replaced.get(one);
  return newer === undefined ? one : latest(newer, replaced);
}

function toHit({ match: { chunk, title }, says }: Candidate, score: number, newer: Candidate | undefined): SearchHit {
  return {
    chunk,
    citation: { documentId: chunk.documentId, title, locator: chunk.locator, quote: quoteOf(says) },
    score,
    ...(newer === undefined ? {} : { contradictedBy: { documentId: newer.match.chunk.documentId, title: newer.match.title, updatedAt: newer.match.updatedAt } }),
  };
}
