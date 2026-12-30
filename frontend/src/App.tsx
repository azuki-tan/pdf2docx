import React, { useEffect, useState } from "react";
import { apiFetch, User } from "./api/client";
import { AdminPage } from "./pages/AdminPage";
import { DocumentsPage } from "./pages/DocumentsPage";
import { HomePage } from "./pages/HomePage";
import { JobDetailPage } from "./pages/JobDetailPage";
import { LoginPage } from "./pages/LoginPage";
import { NewJobPage } from "./pages/NewJobPage";

interface PublicInfo {
  app_name: string;
  announcement: string;
  max_file_mb: number;
  max_pages_per_job: number;
}

interface MeResp {
  user: User;
  announcement: string;
  config_warnings?: string[];
}

export const App: React.FC = () => {
  const [route, setRoute] = useState<string>(() => window.location.pathname || "/");
  const [user, setUser] = useState<User | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [configWarnings, setConfigWarnings] = useState<string[] | undefined>(undefined);
  const [publicInfo, setPublicInfo] = useState<PublicInfo>({
    app_name: "Chuyển đề sang Word",
    announcement: "",
    max_file_mb: 50,
    max_pages_per_job: 200,
  });
  const [booting, setBooting] = useState(true);

  const navigate = (nextRoute: string) => {
    window.history.pushState({}, "", nextRoute);
    setRoute(nextRoute);
    window.scrollTo(0, 0);
  };

  useEffect(() => {
    const onPop = () => setRoute(window.location.pathname || "/");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const loadSession = async () => {
    try {
      const pub = await apiFetch<PublicInfo>("/api/system/public");
      setPublicInfo(pub);
      document.title = pub.app_name;
    } catch {
      // ignore
    }
    try {
      const me = await apiFetch<MeResp>("/api/me");
      setUser(me.user);
      setAnnouncement(me.announcement || "");
      setConfigWarnings(me.config_warnings);
    } catch {
      setUser(null);
    } finally {
      setBooting(false);
    }
  };

  useEffect(() => {
    loadSession();
  }, []);

  const handleLogout = async () => {
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    setUser(null);
    navigate("/");
  };

  if (booting) {
    return (
      <div className="container">
        <p className="muted">Đang tải hệ thống...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        appName={publicInfo.app_name}
        onLogin={async (loggedInUser) => {
          setUser(loggedInUser);
          await loadSession();
          navigate("/");
        }}
      />
    );
  }

  const pageMatch = route.match(/^\/jobs\/([^/]+)\/pages\/(\d+)$/);
  const jobMatch = route.match(/^\/jobs\/([^/]+)$/);

  return (
    <div>
      <header className="topbar">
        <div className="topbar-left">
          <span className="brand">{publicInfo.app_name}</span>
          <nav className="nav" aria-label="Điều hướng chính">
            <button
              type="button"
              className={`nav-btn ${route === "/" ? "active" : ""}`}
              onClick={() => navigate("/")}
            >
              Trang chủ
            </button>
            <button
              type="button"
              className={`nav-btn ${route === "/documents" ? "active" : ""}`}
              onClick={() => navigate("/documents")}
            >
              Tài liệu của tôi
            </button>
            <button
              type="button"
              className={`nav-btn ${route === "/new" ? "active" : ""}`}
              onClick={() => navigate("/new")}
            >
              Tạo mới
            </button>
            {user.role === "admin" && (
              <button
                type="button"
                className={`nav-btn ${route === "/admin" ? "active" : ""}`}
                onClick={() => navigate("/admin")}
              >
                Quản trị
              </button>
            )}
          </nav>
        </div>

        <div className="topbar-right">
          <span>{user.full_name}</span>
          <button type="button" className="btn btn-sm" onClick={handleLogout}>
            Đăng xuất
          </button>
        </div>
      </header>

      <main>
        {pageMatch ? (
          <JobDetailPage jobId={pageMatch[1]} onNavigate={navigate} />
        ) : jobMatch ? (
          <JobDetailPage jobId={jobMatch[1]} onNavigate={navigate} />
        ) : route === "/new" ? (
          <NewJobPage
            user={user}
            maxFileMb={publicInfo.max_file_mb}
            maxPages={publicInfo.max_pages_per_job}
            onCreated={(id) => navigate(`/jobs/${id}`)}
          />
        ) : route === "/documents" ? (
          <DocumentsPage user={user} onNavigate={navigate} />
        ) : route === "/admin" && user.role === "admin" ? (
          <AdminPage onNavigate={navigate} />
        ) : (
          <HomePage
            announcement={announcement}
            configWarnings={configWarnings}
            onNavigate={navigate}
          />
        )}
      </main>
    </div>
  );
};
