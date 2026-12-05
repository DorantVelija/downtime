// Adds the local server's address + token to the app while you run it from this computer
// with Expo Go (`npm start`). The server writes ../server/.pairing.json when it starts.
// Nothing here is needed for an installed build: that one pairs by scanning the QR code
// in the web app (Settings → Phone app).
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  let pairing = null;
  if (process.env.DOWNTIME_NO_AUTOPAIR !== '1') {
    try {
      pairing = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'server', '.pairing.json'), 'utf8'));
    } catch {
      pairing = null; // server not started yet: the app will ask to pair
    }
  }
  return { ...config, extra: { ...(config.extra || {}), downtime: pairing } };
};
