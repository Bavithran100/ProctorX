import { useEffect } from "react";
import { useDispatch } from "react-redux";
import { loginSuccess, logout } from "../../shared/state/AuthSlice";
import Client, { fetchCsrfToken } from "../../shared/api/Client";

export default function AppInitializer({ children }) {
  const dispatch = useDispatch();

  useEffect(() => {
    async function fetchData() {
      try {
        const res = await Client.get("/me", { timeout: 3500 });
        await fetchCsrfToken(3000);
        if (res.data) {
          dispatch(
            loginSuccess({
              ...res.data,
              user: res.data.email
            })
          );
        }
      } catch {
        // Fetch CSRF token in memory for unauthenticated visitor (with quick timeout)
        await fetchCsrfToken(2500);
        dispatch(logout());
      }
    }
    fetchData();
  }, [dispatch]);

  return children;
}
