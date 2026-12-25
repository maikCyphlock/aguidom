import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

/** Base de datos con los permisos del servidor. Null si este despliegue no la tiene. */
export function serverBackend() {
  const url = process.env.AMPLIFY_BACKEND_URL;
  return url ? createClient(url, { awsCredentialsProvider: fromNodeProviderChain() }) : null;
}
