import type { Firestore } from "firebase-admin/firestore";

import type { ClientMetadata } from "./client-metadata";
import type { OAuthScope } from "./config";

export type AuthorizationRequestParams = URLSearchParams | Record<string, string | undefined>;

export type OAuthClientOptions = {
  origin?: string;
  now?: Date;
  fetchFn?: typeof fetch;
  db?: Firestore;
};

export type ValidatedAuthorizationRequest = {
  responseType: "code";
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  scope: OAuthScope[];
  resource: string;
  issuer: string;
  state?: string;
  clientMetadata: ClientMetadata;
};

export type IssueAuthorizationCodeInput = {
  validatedRequest: ValidatedAuthorizationRequest;
  uid: string;
  db?: Firestore;
  now?: Date;
};

export type IssuedAuthorizationCode = {
  code: string;
  redirectUri: string;
  state?: string;
  issuer: string;
  expiresAt: Date;
};

export type OAuthTokenClaims = {
  uid: string;
  clientId: string;
  scopes: OAuthScope[];
  resource: string;
  expiresAt: Date;
};
