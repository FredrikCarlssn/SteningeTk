// Skickar varje anrop oförändrat (samma adress, headers och kropp) till Workern "sgtk".
export default {
  fetch(request, env) {
    return env.APP.fetch(request);
  },
};
