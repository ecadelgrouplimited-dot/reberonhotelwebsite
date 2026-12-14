'use client';
import { createContext, useContext } from 'react';
import { get, post } from '@/lib/api';

/**
 * The same scanning screens serve two sign-ins (ADR-096): a House account (the default) and the
 * employee-number-and-PIN page, which gets its own client. Paths are written as `/rounds/…`.
 */
export interface RoundsClient {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  /** True on the PIN page: no managers' actions there */
  staff: boolean;
}

export const houseClient: RoundsClient = { get, post, staff: false };

const Ctx = createContext<RoundsClient>(houseClient);
export const RoundsClientProvider = Ctx.Provider;
export const useRoundsClient = () => useContext(Ctx);
