import { createCore } from '@gimble/core';
import { HubSpot } from '@gimble/hubspot';

if (new HubSpot().name !== 'hubspot') throw new Error('The connector has no name.');
if (typeof createCore !== 'function') throw new Error('The core has no createCore function.');
console.log('Loaded with import.');
