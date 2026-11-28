/**
 * Grants the platform-admin role to an existing account.
 *   npm run create-admin -- someone@example.com
 */
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { User } from '../src/modules/users/user.model.js';

const email = process.argv[2]?.toLowerCase();
if (!email) {
  console.error('Usage: npm run create-admin -- <email of an existing account>');
  process.exit(1);
}
await connectDatabase();
const user = await User.findOneAndUpdate({ email }, { $set: { role: 'admin' }, $inc: { tokenVersion: 1 } }, { returnDocument: 'after' });
console.log(user ? `${email} is now a platform admin (sign in again to refresh the session).` : `No account found for ${email}. Register first.`);
await disconnectDatabase();
