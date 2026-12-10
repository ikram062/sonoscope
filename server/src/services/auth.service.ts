import prisma from "../db/prisma";
import { generateToken } from "../utils/jwt";
import bcrypt from "bcrypt";
import jwt, { JwtPayload } from "jsonwebtoken";

export const register = async (
  username: string,
  email: string,
  password: string,
) => {
  const saltRounds = 10;

  const assertFree = async () => {
    if (await prisma.user.findUnique({ where: { email } })) {
      throw new Error("Email already used");
    }
    if (await prisma.user.findUnique({ where: { username } })) {
      throw new Error("Username already used");
    }
  };
  await assertFree();

  const hashedPassword = await bcrypt.hash(password, saltRounds);

  const user = await prisma.user
    .create({
      data: {
        username,
        email,
        password: hashedPassword,
      },
    })
    .catch(async (err: { code?: string }) => {
      // Two sign-ups at once both pass the check above; the database refuses the second.
      if (err?.code === "P2002") await assertFree();
      throw err;
    });

  const tokens = generateToken(user);

  const { password: _, ...userWithoutPassword } = user;

  return { tokens, user: userWithoutPassword };
};

export const login = async (email: string, password: string) => {
  const user = await prisma.user.findUnique({
    where: { email },
  });

  if (!user) {
    throw new Error("Invalid credentials");
  }

  const correctPassowrd = await bcrypt.compare(password, user.password);

  if (!correctPassowrd) {
    throw new Error("Invalid credentials");
  }

  const tokens = generateToken(user);
  const { password: _, ...userWithoutPassword } = user;

  return { tokens, user: userWithoutPassword };
};

export const refreshToken = async (refreshToken: string) => {
  const payload = jwt.verify(
    refreshToken,
    process.env.REFRESH_TOKEN_SECRET!,
  ) as JwtPayload;

  if (!payload) {
    throw new Error("Invalid refresh token");
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.userId },
  });

  if (!user) {
    throw new Error("User not found");
  }

  const tokens = generateToken(user);
  const { password: _, ...userWithoutPassword } = user;

  return { tokens, user: userWithoutPassword };
};

export const getCurrentUser = async (id: string) => {
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      username: true,
      email: true,
      genre: true,
      createdAt: true,
      plan: true,
    },
  });

  if (!user) {
    throw new Error("User not found");
  }

  return user;
};
