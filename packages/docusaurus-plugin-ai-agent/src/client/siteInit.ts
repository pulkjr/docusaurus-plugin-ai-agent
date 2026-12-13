/**
 * Client module (runs once, before the app renders): tells siteStorage which
 * site this is, so data is kept per baseUrl when several sites share an origin.
 */
import siteConfig from '@generated/docusaurus.config';
import { setSiteBaseUrl } from './siteStorage.js';

setSiteBaseUrl(siteConfig.baseUrl);
