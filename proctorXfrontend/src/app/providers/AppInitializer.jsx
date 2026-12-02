import { useEffect } from "react";
import { useDispatch } from "react-redux";
import { loginSuccess, logout } from "../../shared/state/AuthSlice";
import Client, { clearCsrfToken, fetchCsrfToken } from "../../shared/api/Client";

export default function AppInitializer({ children }) {
  const dispatch = useDispatch();

  useEffect(() => {
    async function fetchData() {
      try {
        const res = await Client.get("/me", { timeout: 3500 });
        if (res.data) {
          await fetchCsrfToken(3000);
          dispatch(
            loginSuccess({
              ...res.data,
              user: res.data.email
            })
          );
        }
      } catch {
        // Do not mint an anonymous JSESSIONID for unauthenticated visitors
        clearCsrfToken();
        dispatch(logout());
      }
    }
    fetchData();
  }, [dispatch]);

  return children;
}
