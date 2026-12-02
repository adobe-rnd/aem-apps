// The apps ship the SDK's validators, shared schemas and document schema helpers; build with
// `npm run build:da-sc-sdk`.
export {
  validateSchema,
  validateData,
  getSharedSchema,
  isDocumentSchema,
  toDocumentSchema,
  fromDocumentSchema,
} from '@adobe/da-sc-sdk';
