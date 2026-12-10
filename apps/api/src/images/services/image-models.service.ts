import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { emailUnverified, noModel, unavailable } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import type { CloudImageModel } from '../../model-providers/lib/cloud-models.js';
import { IMAGE_CATALOG } from '../../model-providers/lib/routing-catalog.js';
import { ModelProvidersService } from '../../model-providers/services/model-providers.service.js';
import type { Effort } from '../../runs/lib/effort.js';
import { User } from '../../users/entities/user.entity.js';
import { imageModel } from '../lib/image-models.js';
import type { ImageCandidate, ImageRoute } from '../lib/image-toolset.js';
import { GOOGLE_API_ROOT } from '../lib/interactions.js';

/** The image class's models at an effort, best first, as `{ provider, id }`. */
function ranked(effort: Effort): Array<{ provider: string; id: string }> {
  return IMAGE_CATALOG[effort].map((key) => {
    const slash = key.indexOf('/');
    return { provider: key.slice(0, slash), id: key.slice(slash + 1) };
  });
}

/** Otterflo's own table's candidate: Google's prices. */
function tableCandidate(model: { provider: string; id: string }): ImageCandidate | null {
  const known = imageModel(model.provider, model.id);
  return known
    ? { model: { provider: known.provider, id: known.id, name: known.name }, rates: known.rates, limits: { imageTokens: known.imageTokens, maxOutputTokens: known.maxOutputTokens } }
    : null;
}

/** A cloud image model as a candidate: the cloud's prices and limits, as its gateway counts the call. */
function cloudCandidate(image: CloudImageModel): ImageCandidate {
  return {
    model: { provider: image.provider, id: image.id, name: image.name },
    rates: { input: image.prices.input, output: image.prices.output, image: image.prices.imageOutput },
    limits: { imageTokens: image.imageTokens, maxOutputTokens: image.maxOutputTokens },
  };
}

const NO_IMAGE_MODEL = "Making images needs a Google key, and this workspace's model providers have none. An owner or admin can add one in Settings › Models.";

/**
 * Which image model makes a caller's image, and with whose key (contracts/model-routing.md,
 * "Images"), as search answers resolve theirs: the workspace's own Google key when it added model
 * providers of its own; else the deployment's included image models (INCLUDED_IMAGE_MODELS);
 * else Otterflo Cloud's, with a token minted for each call. Never a runner's development key, and
 * no key ever leaves the API.
 */
@Injectable()
export class ImageModelsService {
  private readonly allowPrivate: boolean;

  constructor(
    private readonly providers: ModelProvidersService,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectEnv() env: Env,
  ) {
    this.allowPrivate = env.ALLOW_PRIVATE_MODEL_ENDPOINTS;
  }

  /** Whether generate_image is listed for the workspace now: an image model it can use, as far as can be told without a call. */
  async listed(workspaceId: string): Promise<boolean> {
    if (await this.providers.hasOwnProviders(workspaceId)) {
      const first = ranked('medium')[0]!;
      return (await this.providers.credentialsFor(workspaceId, first)).providerId !== null;
    }
    const included = this.providers.included;
    if (included) return included.imageModels.length > 0;
    const cloud = await this.providers.cloudFor([]);
    return !!cloud?.list?.images.length;
  }

  /**
   * Where a person's image calls go now, best model first, or a refusal: `no_model` (no image model
   * serves the workspace, or its key can't be read), `email_unverified` (included or cloud models),
   * `plan_limit` and `unavailable` (Otterflo Cloud's allowance, or the cloud out of reach).
   */
  async route(workspaceId: string, userId: string, effort: Effort): Promise<ImageRoute> {
    const wanted = ranked(effort);
    const base = { allowPrivate: this.allowPrivate };

    if (await this.providers.hasOwnProviders(workspaceId)) {
      const credentials = await this.providers.credentialsFor(workspaceId, wanted[0]!);
      if (credentials.providerId === null) throw noModel(NO_IMAGE_MODEL);
      if (credentials.keyUnreadable) throw noModel("The Google key saved for this workspace can't be read. An owner or admin can add it again in Settings › Models.");
      if (!credentials.apiKey) throw noModel(NO_IMAGE_MODEL);
      const apiKey = credentials.apiKey;
      return {
        ...base,
        label: 'Google',
        candidates: wanted.map(tableCandidate).filter((candidate): candidate is ImageCandidate => !!candidate),
        included: false,
        throughCloud: false,
        open: async () => ({ baseUrl: GOOGLE_API_ROOT, apiKey, release: async () => undefined }),
      };
    }

    const included = this.providers.included;
    if (included) {
      const candidates = wanted
        .filter((model) => model.provider === included.provider && included.imageModels.includes(model.id))
        .map(tableCandidate)
        .filter((candidate): candidate is ImageCandidate => !!candidate);
      if (!candidates.length) throw noModel("This server's included AI doesn't make images. An owner or admin can add a Google key in Settings › Models.");
      await this.requireVerified(userId, "Verify your email address to make images with this deployment's included AI, or add your own model key in Settings.");
      const apiKey = included.apiKey;
      return { ...base, label: 'Google', candidates, included: true, throughCloud: false, open: async () => ({ baseUrl: GOOGLE_API_ROOT, apiKey, release: async () => undefined }) };
    }

    const cloud = await this.providers.cloudFor([]);
    if (cloud) {
      if (!cloud.list) throw unavailable("Otterflo Cloud's models can't be reached right now. Try again in a few minutes.");
      const served = cloud.list.images;
      const candidates = wanted
        .map((model) => served.find((image) => image.provider === model.provider && image.id === model.id))
        .filter((image): image is CloudImageModel => !!image)
        .map(cloudCandidate);
      if (!candidates.length) throw noModel("Otterflo Cloud doesn't make images for this server yet. An owner or admin can add a Google key in Settings › Models.");
      await this.requireVerified(userId, "Verify your email address to make images with Otterflo Cloud's models, or add your own model key in Settings.");
      await this.providers.cloud.checkStart();
      return {
        ...base,
        label: 'Otterflo Cloud',
        candidates,
        included: false,
        throughCloud: true,
        open: async (call) => {
          const token = await this.providers.cloud.forImage({ id: call.id, workspaceId, userId }, call.models, call.worstCents);
          return { baseUrl: token.baseUrl, apiKey: token.apiKey, release: () => this.providers.cloud.revokeToken(token.tokenId) };
        },
      };
    }
    throw noModel('Making images needs a model provider. An owner or admin can add a Google key in Settings › Models.');
  }

  private async requireVerified(userId: string, message: string): Promise<void> {
    if (!(await this.users.exists({ where: { id: userId, emailVerified: true } }))) throw emailUnverified(message);
  }
}
