"use client";

import { createContext, useContext } from "react";

const MuseReviewAccess = createContext(false);

export const MuseReviewAccessProvider = MuseReviewAccess.Provider;

export function useMuseReviewAccess() {
  return useContext(MuseReviewAccess);
}
