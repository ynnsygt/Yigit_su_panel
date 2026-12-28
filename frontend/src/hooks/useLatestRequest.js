import { useCallback, useRef } from 'react';

export const useLatestRequest = () => {
  const sequenceRef = useRef(0);
  return useCallback(() => {
    const requestId = ++sequenceRef.current;
    return () => sequenceRef.current === requestId;
  }, []);
};
