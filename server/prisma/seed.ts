/**
 * Seeds the team's test accounts: <name>@sonoscope.com, password <name>.
 * Safe to rerun: existing accounts get their password reset, nothing is duplicated.
 *
 *   npm run seed
 */
import "dotenv/config";
import bcrypt from "bcrypt";
import prisma from "../src/db/prisma";

const names = ["ikram", "rayane", "hiba", "sami", "nizar"];

async function main() {
  for (const name of names) {
    const email = `${name}@sonoscope.com`;
    const password = await bcrypt.hash(name, 10);
    await prisma.user.upsert({
      where: { email },
      create: { email, username: name, password },
      update: { username: name, password },
    });
    console.log(`${email.padEnd(22)} password: ${name}`);
  }
}

main()
  .catch((e: unknown) => {
    console.error(`Seed failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
