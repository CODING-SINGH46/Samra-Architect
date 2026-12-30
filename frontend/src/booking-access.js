export function getBookingAccessToken(bookingId) {
  const storageKey = `booking-access:${bookingId}`;
  const parameters = new URLSearchParams(window.location.search);
  const queryToken = parameters.get("accessToken");
  if (queryToken) {
    sessionStorage.setItem(storageKey, queryToken);
    parameters.delete("accessToken");
    const query = parameters.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`
    );
    return queryToken;
  }
  return sessionStorage.getItem(storageKey);
}
