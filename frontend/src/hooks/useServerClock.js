import { useEffect, useState } from 'react';
import axios from 'axios';
import { API_URL } from '../config';
import { getLocalDateString } from '../utils/appHelpers';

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
        if (typeof data.timezoneOffsetMinutes === 'number') {
          setServerTimezoneOffsetMinutes(data.timezoneOffsetMinutes);
        }
        const date = data.date || getLocalDateString(serverNow);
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

    let timerId;
    const scheduleMidnightReset = () => {
      const serverNow = new Date(Date.now() + serverOffsetMs);
      const nextMidnight = new Date(serverNow);
      nextMidnight.setHours(24, 0, 0, 0);
      const msUntilMidnight = Math.max(nextMidnight.getTime() - serverNow.getTime(), 0);

      timerId = setTimeout(() => {
        const nowServer = new Date(Date.now() + serverOffsetMs);
        const today = getLocalDateString(nowServer);
        setServerDate(today);
        setStartDate(today);
        setEndDate(today);
        setMidnightResetCount((count) => count + 1);
        scheduleMidnightReset();
      }, msUntilMidnight + 50);
    };

    scheduleMidnightReset();
    return () => clearTimeout(timerId);
  }, [isReady, serverOffsetMs]);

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
