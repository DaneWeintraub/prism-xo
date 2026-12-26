using System;
using System.Web;
using System.Configuration;

namespace PrismXO.Security
{
    public sealed class HttpsRedirectModule : IHttpModule
    {
        public void Init(HttpApplication application)
        {
            application.BeginRequest += EnforceHttps;
        }

        public void Dispose()
        {
        }

        private static void EnforceHttps(object sender, EventArgs e)
        {
            var application = (HttpApplication)sender;
            HttpContext context = application.Context;
            if (context.Request.IsSecureConnection)
            {
                return;
            }

            string origin = ConfigurationManager.AppSettings["PrismXOOrigin"];
            Uri uri;
            if (!Uri.TryCreate(origin, UriKind.Absolute, out uri) || uri.Scheme != Uri.UriSchemeHttps
                || uri.Host == "example.invalid" || uri.UserInfo.Length != 0)
            {
                context.Response.StatusCode = 503;
                context.Response.SuppressContent = true;
                application.CompleteRequest();
                return;
            }

            string root = context.Request.ApplicationPath.TrimEnd('/') + "/";
            bool safeMethod = String.Equals(context.Request.HttpMethod, "GET", StringComparison.OrdinalIgnoreCase)
                || String.Equals(context.Request.HttpMethod, "HEAD", StringComparison.OrdinalIgnoreCase);
            string rawUrl = (context.Request.RawUrl ?? root).Replace("\r", "").Replace("\n", "");
            if (!rawUrl.StartsWith(root, StringComparison.OrdinalIgnoreCase))
            {
                rawUrl = root;
            }

            context.Response.Clear();
            context.Response.StatusCode = safeMethod ? 301 : 303;
            context.Response.StatusDescription = safeMethod ? "Moved Permanently" : "See Other";
            context.Response.RedirectLocation = uri.GetLeftPart(UriPartial.Authority) + (safeMethod ? rawUrl : root);
            context.Response.Cache.SetCacheability(HttpCacheability.NoCache);
            context.Response.Cache.SetNoStore();
            context.Response.SuppressContent = true;
            application.CompleteRequest();
        }
    }
}
