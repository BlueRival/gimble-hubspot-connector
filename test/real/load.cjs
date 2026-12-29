const { connect } = require('@gimble/core');
const { hubspot: connector } = require('@gimble/hubspot');

if (typeof connector.configure !== 'function') throw new Error('The connector has no configure function.');
if (typeof connect !== 'function') throw new Error('The core has no connect function.');
console.log('Loaded with require.');
