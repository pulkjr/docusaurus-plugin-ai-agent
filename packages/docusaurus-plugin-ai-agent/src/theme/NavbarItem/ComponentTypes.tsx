import ComponentTypes from '@theme-init/NavbarItem/ComponentTypes';
import AiAgentNavbarItem from '../AiAgent/NavbarItem.js';

/** Registers `type: 'custom-aiAgent'` for navbar items. */
const types: typeof ComponentTypes = {
  ...ComponentTypes,
  'custom-aiAgent': AiAgentNavbarItem,
};
export default types;
