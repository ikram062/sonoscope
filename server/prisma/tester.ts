/**
 * Gives someone a paid plan by hand, for testing while payments are switched off.
 * Creates the account if it doesn't exist (with a random password unless you give
 * one) and prints the sign-in details to hand over.
 *
 *   npm run tester -- tester@example.com PRODUCER [password]
 *   npm run tester -- tester@example.com FREE        (takes the plan back)
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import bcrypt from "bcrypt";
import type { Plan } from "@prisma/client";
import prisma from "../src/db/prisma";

const PLANS: Plan[] = ["FREE", "MUSIC_LOVER", "PRODUCER"];

async function main() {
  const [email, planArg, given] = process.argv.slice(2);
  const plan = planArg?.toUpperCase() as Plan;
  if (!email?.includes("@") || !PLANS.includes(plan)) {
    console.error(`Usage: npm run tester -- <email> <${PLANS.join("|")}> [password]`);
    process.exitCode = 1;
    return;
  }
  const paid = plan !== "FREE";
  const planFields = {
    plan,
    planStatus: paid ? "tester" : null,
    planInterval: paid ? "month" : null,
    planRenewsAt: null,
    planCancelling: false,
  };
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  let password: string | null = null;
  if (existing) {
    password = given ?? null;
    await prisma.user.update({
      where: { email },
      data: { ...planFields, ...(given ? { password: await bcrypt.hash(given, 10) } : {}) },
    });
  } else {
    password = given ?? randomBytes(6).toString("base64url");
    let username = email.split("@")[0]!.replace(/[^a-zA-Z0-9_]/g, "").slice(0, 20) || "tester";
    if (await prisma.user.findUnique({ where: { username } })) username += randomBytes(2).toString("hex");
    await prisma.user.create({ data: { email, username, password: await bcrypt.hash(password, 10), ...planFields } });
  }
  console.log(`${existing ? "Updated" : "Created"} ${email}: ${plan}`);
  if (password) console.log(`Password: ${password}`);
  else console.log("Password unchanged.");
}

main()
  .catch((e: unknown) => {
    console.error(`Failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
