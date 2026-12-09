const bcrypt = require('bcryptjs');
const pool = require('../db');

function readHidden(prompt) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
      reject(new Error('Run this command in an interactive terminal so the password can be entered securely.'));
      return;
    }

    process.stdout.write(prompt);
    let value = '';

    function finish(error) {
      process.stdin.removeListener('data', onData);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    }

    function onData(chunk) {
      for (const character of chunk) {
        if (character === '\u0003') {
          finish(new Error('User creation cancelled.'));
          return;
        }
        if (character === '\r' || character === '\n') {
          finish();
          return;
        }
        if (character === '\u007f' || character === '\b') {
          value = value.slice(0, -1);
        } else if (character >= ' ') {
          value += character;
        }
      }
    }

    process.stdin.setRawMode(true);
    process.stdin.setEncoding('utf8');
    process.stdin.resume();
    process.stdin.on('data', onData);
  });
}

async function main() {
  const username = process.argv[2] && process.argv[2].trim();
  if (!username || username.length > 50) {
    throw new Error('Usage: npm run create-user -- <username> (username must be 1-50 characters).');
  }

  const password = await readHidden('Password (8-72 UTF-8 bytes): ');
  const passwordBytes = Buffer.byteLength(password, 'utf8');
  if (passwordBytes < 8 || passwordBytes > 72) {
    throw new Error('Password must be between 8 and 72 UTF-8 bytes.');
  }

  const existing = await pool.query('SELECT username FROM users WHERE username = ?', [username]);
  if (existing.length > 0) {
    throw new Error('That username already exists.');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await pool.query(
    'INSERT INTO users (username, password_hash) VALUES (?, ?)',
    [username, passwordHash]
  );
  console.log(`Created account: ${username}`);
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
