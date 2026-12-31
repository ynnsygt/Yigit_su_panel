import { useEffect, useState } from 'react';
import axios from 'axios';
import { API_URL } from '../config';
import {
  getLocalDateString,
  getDateStringForOffset,
  getMsUntilNextMidnightForOffset
} from '../utils/appHelpers';

let inFlightServerTimeRequest = null;

const requestServerTime = () => {
  if (!inFlightServerTimeRequest) {
    inFlightServerTimeRequest = axios
      .get(`${API_URL}/api/system/time`)
      .then((res) => res.data)
      .finally(() => {
        inFlightServerTimeRequest = null;
      });
  }
  return inFlightServerTimeRequest;
};

const getLocalMsUntilNextMidnight = (epochMs) => {
  const nextMidnight = new Date(epochMs);
  nextMidnight.setHours(24, 0, 0, 0);
  return Math.max(nextMidnight.getTime() - epochMs, 0);
};

export const useServerClock = () => {
  const [isReady, setIsReady] = useState(false);
  const [serverDate, setServerDate] = useState(() => getLocalDateString());
  const [startDate, setStartDate] = useState(() => getLocalDateString());
  const [endDate, setEndDate] = useState(() => getLocalDateString());
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [serverTimezoneOffsetMinutes, setServerTimezoneOffsetMinutes] = useState(null);
  const [midnightResetCount, setMidnightResetCount] = useState(0);

  useEffect(() => {
    let cancelled = false;

    const initialize = async () => {
      try {
        const data = await requestServerTime();
        if (cancelled) return;

        const serverNow = new Date(data.now);
        const offset = Number.isNaN(serverNow.getTime()) ? 0 : serverNow.getTime() - Date.now();
        setServerOffsetMs(offset);
        const timezoneOffset = typeof data.timezoneOffsetMinutes === 'number'
          && Number.isFinite(data.timezoneOffsetMinutes)
          ? data.timezoneOffsetMinutes
          : null;
        setServerTimezoneOffsetMinutes(timezoneOffset);
        const date = typeof data.date === 'string' && data.date
          ? data.date
          : getDateStringForOffset(serverNow.getTime(), timezoneOffset);
        setServerDate(date);
        setStartDate(date);
        setEndDate(date);
      } catch (err) {
        console.error(err);
      } finally {
        if (!cancelled) setIsReady(true);
      }
    };

    initialize();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isReady) return undefined;

    const currentServerDate = () => {
      const serverNowMs = Date.now() + serverOffsetMs;
      return getDateStringForOffset(serverNowMs, serverTimezoneOffsetMinutes);
    };

    let timerId;
    const scheduleMidnightReset = () => {
      const serverNowMs = Date.now() + serverOffsetMs;
      const msUntilMidnight = serverTimezoneOffsetMinutes === null
        ? getLocalMsUntilNextMidnight(serverNowMs)
        : getMsUntilNextMidnightForOffset(serverNowMs, serverTimezoneOffsetMinutes);

      timerId = setTimeout(() => {
        const today = currentServerDate();
        setServerDate(today);
        setStartDate(today);
        setEndDate(today);
        setMidnightResetCount((count) => count + 1);
        scheduleMidnightReset();
      }, msUntilMidnight + 50);
    };

    scheduleMidnightReset();
    return () => clearTimeout(timerId);
  }, [isReady, serverOffsetMs, serverTimezoneOffsetMinutes]);

  return {
    isReady,
    serverDate,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    serverOffsetMs,
    serverTimezoneOffsetMinutes,
    midnightResetCount
  };
};
