import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../config/config.ts";

// Métodos que só leem: um site alheio não muda nada com eles.
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Sec-Fetch-Site que vem da própria origem ("none" = digitado pelo usuário).
const TRUSTED_FETCH_SITES = new Set(["same-origin", "none"]);

interface GuardedRequest {
  readonly method: string;
  readonly headers: {
    readonly origin?: string;
    readonly "sec-fetch-site"?: string;
  };
}

/**
 * Defesa contra CSRF, junto com o SameSite=Strict do cookie: um POST (ou PUT,
 * PATCH, DELETE) só passa se o navegador disser que veio do front-end.
 *
 * - Com Origin: precisa ser igual à APP_ORIGIN ("null" nunca é).
 * - Sem Origin: o Sec-Fetch-Site, se vier, precisa ser da mesma origem.
 * - Sem nenhum dos dois: não é um navegador, e sem navegador não há vítima de
 *   CSRF (o ataque usa o cookie que o navegador da vítima manda sozinho).
 */
@Injectable()
export class OriginGuard implements CanActivate {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<GuardedRequest>();
    if (SAFE_METHODS.has(request.method)) {
      return true;
    }

    const { origin, "sec-fetch-site": fetchSite } = request.headers;
    const allowed =
      origin !== undefined
        ? origin === this.config.APP_ORIGIN
        : fetchSite === undefined || TRUSTED_FETCH_SITES.has(fetchSite);
    if (!allowed) {
      throw new ForbiddenException({ error: "cross_origin_request" });
    }
    return true;
  }
}
