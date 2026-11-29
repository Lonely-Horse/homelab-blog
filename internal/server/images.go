package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"homelab-blog/internal/db"
	"homelab-blog/internal/images"
	"io"
	"net/http"
	"path/filepath"
	"strings"
)

func (s *Server) handlerImage(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	img, err := s.images.Get(name)
	if err != nil {
		http.NotFound(w, r)
		return
	}

	w.Header().Set("Content-Type", img.MIME)
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Content-Security-Policy", "sandbox")

	http.ServeContent(w, r, name, img.UpdatedAt, bytes.NewReader(img.Data))

}

func sniffImage(head []byte) (mime, ext string, ok bool) {
	if len(head) > 512 {
		head = head[:512]
	}

	ty := http.DetectContentType(head)
	ty = strings.TrimSpace(strings.Split(ty, ";")[0])
	switch ty {
	case "image/png":
		return "image/png", ".png", true
	case "image/jpeg":
		return "image/jpeg", ".jpg", true
	case "image/webp":
		return "image/webp", ".webp", true
	case "text/xml", "text/plain":
		if bytes.Contains(bytes.ToLower(head), []byte("<svg")) {
			return "image/svg+xml", ".svg", true
		}
	}
	return "", "", false
}

func (s *Server) handlerImageUpload(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	r.Body = http.MaxBytesReader(w, r.Body, s.cfg.MaxImageBytes+64<<10)

	var maxErr *http.MaxBytesError
	err := r.ParseMultipartForm(s.cfg.ImageMemoryBytes)
	switch {
	case errors.As(err, &maxErr):
		w.WriteHeader(http.StatusRequestEntityTooLarge)
		w.Write([]byte(`{"error":"request too larage"}`))
		return
	case err != nil:
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte(`{"error":"bad request"}`))
		return
	}

	f, hdr, err := r.FormFile("file")
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte(`{"error":"bad request"}`))
		return
	}
	defer f.Close()

	res, err := io.ReadAll(f)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		w.Write([]byte(`{"error":"internal server error"}`))
		return
	}

	mime, ext, ok := sniffImage(res)
	if !ok {
		w.WriteHeader(http.StatusUnsupportedMediaType)
		w.Write([]byte(`{"error":"unsupported media type"}`))
		return
	}

	base := strings.TrimSuffix(filepath.Base(hdr.Filename), filepath.Ext(hdr.Filename))
	name := images.NormalizeName(base) + ext
	err = images.ValidateName(name)
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte(`{"error":"bad request"}`))
		return
	}

	img := &images.Image{
		Name:      name,
		MIME:      mime,
		Data:      res,
		CreatedAt: db.NowUTC(),
		UpdatedAt: db.NowUTC(),
	}
	err = s.images.Create(img)
	switch {
	case errors.Is(err, images.ErrDuplicate):
		w.WriteHeader(http.StatusConflict)
		w.Write([]byte(`{"error":"conflict"}`))
		return
	case errors.Is(err, images.ErrInvalidName):
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte(`{"error":"bad request"}`))
		return
	case err != nil:
		w.WriteHeader(http.StatusInternalServerError)
		w.Write([]byte(`{"error":"internal server error"}`))
		return
	}

	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(map[string]string{"name": name, "url": "/images/" + name})

}

func (s *Server) handlerImageReplace(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	r.Body = http.MaxBytesReader(w, r.Body, s.cfg.MaxImageBytes+64<<10)

	var maxErr *http.MaxBytesError
	err := r.ParseMultipartForm(s.cfg.ImageMemoryBytes)
	switch {
	case errors.As(err, &maxErr):
		w.WriteHeader(http.StatusRequestEntityTooLarge)
		w.Write([]byte(`{"error":"request too larage"}`))
		return
	case err != nil:
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte(`{"error":"bad request"}`))
		return
	}

	f, _, err := r.FormFile("file")
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte(`{"error":"bad request"}`))
		return
	}
	defer f.Close()

	res, err := io.ReadAll(f)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		w.Write([]byte(`{"error":"internal server error"}`))
		return
	}

	mime, _, ok := sniffImage(res)
	if !ok {
		w.WriteHeader(http.StatusUnsupportedMediaType)
		w.Write([]byte(`{"error":"unsupported media type"}`))
		return
	}

	name := r.PathValue("name")
	err = images.ValidateName(name)
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte(`{"error":"bad request"}`))
		return
	}

	err = s.images.Replace(name, mime, res)
	switch {
	case errors.Is(err, images.ErrInvalidName):
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte(`{"error":"bad request"}`))
		return
	case errors.Is(err, images.ErrNotFound):
		w.WriteHeader(http.StatusNotFound)
		w.Write([]byte(`{"error":"not found"}`))
		return
	case err != nil:
		w.WriteHeader(http.StatusInternalServerError)
		w.Write([]byte(`{"error":"internal server error"}`))
		return
	}

	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(map[string]string{"name": name, "url": "/images/" + name})

}

func (s *Server) handlerImageDelete(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	force := r.URL.Query().Get("force") == "1"
	if !force {
		refs, err := s.posts.ReferencingImage(name)
		if err != nil {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusInternalServerError)
			w.Write([]byte(`{"error":"internal server error"}`))
			return
		}

		if len(refs) > 0 {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusConflict)
			json.NewEncoder(w).Encode(map[string]any{"error": "referenced", "posts": refs})
			return
		}
	}

	err := s.images.Delete(name)
	switch {
	case errors.Is(err, images.ErrNotFound):
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusNotFound)
		w.Write([]byte(`{"error":"Not found"}`))
		return
	case err != nil:
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusInternalServerError)
		w.Write([]byte(`{"error":"internal server error"}`))
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handlerImageUsage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	name := r.PathValue("name")
	refs, err := s.posts.ReferencingImage(name)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		w.Write([]byte(`{"error":"internal server error"}`))
		return
	}

	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(map[string]any{"posts": refs})
}

type imagePageData struct {
	List []*images.Image
}

func (s *Server) handlerImagePage(w http.ResponseWriter, r *http.Request) {
	list, err := s.images.List()
	if err != nil {
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}

	s.render(w, http.StatusOK, "admin_images.html", imagePageData{List: list})
}
