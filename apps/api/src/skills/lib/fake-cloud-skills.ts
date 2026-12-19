// Otterflo Cloud's verified skills list in memory, mounted on the fake cloud (`OTTERFLO_CLOUD=fake`;
// refused in production): `GET /v1/catalog/skills` as contracts/skills-catalog.md says, so the real
// client code runs against it. It answers the bundled list, or the seed's (`cloud.skills`), and a
// test may change it (`list`). Framework-free.
import type { FakeAnswer, FakeCloud, FakeRequest } from '../../cloud/lib/fake-cloud.js';
import { FakeError } from '../../cloud/lib/fake-cloud.js';
import { readSkillCatalog, SKILL_CATALOG_PATH, type VerifiedSkillList } from './skill-catalog.js';
import { BUNDLED_SKILLS } from './verified-skills.js';

export class FakeCloudSkills {
  /** What the route answers now. */
  list: VerifiedSkillList;
  /** How many times the route was read: tests check the product's cache. */
  reads = 0;

  constructor(
    private readonly cloud: FakeCloud,
    seed?: unknown,
  ) {
    this.list = readSkillCatalog(seed) ?? BUNDLED_SKILLS;
  }

  attach(): void {
    this.cloud.mount([SKILL_CATALOG_PATH], (request) => this.handle(request), { service: null, workspace: false });
  }

  private async handle(request: FakeRequest): Promise<FakeAnswer | null> {
    if (request.path !== SKILL_CATALOG_PATH) return null;
    if (request.method !== 'GET') throw new FakeError(404, 'not_found', 'Nothing here.');
    this.reads++;
    return { status: 200, body: this.list, headers: { 'cache-control': 'max-age=600' } };
  }
}
