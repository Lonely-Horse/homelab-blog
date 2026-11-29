package images

import (
	"database/sql"
	"errors"
	"homelab-blog/internal/db"
	"strings"
)

type Store struct {
	db *sql.DB
}

func NewStore(database *sql.DB) *Store {
	return &Store{
		db: database,
	}
}

func (s *Store) Create(img *Image) error {
	query := "INSERT INTO images(name,mime,size,data,created_at,updated_at) VALUES (?,?,?,?,?,?)"
	_, err := s.db.Exec(query, img.Name, img.MIME, len(img.Data), img.Data, db.NowUTC(), db.NowUTC())
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint failed") {
			return ErrDuplicate
		}
		return err
	}

	return nil
}

func (s *Store) Get(name string) (*Image, error) {
	img := &Image{Name: name}

	query := "SELECT mime,size,data,created_at,updated_at FROM images WHERE name = ?"
	err := s.db.QueryRow(query, name).Scan(&img.MIME, &img.Size, &img.Data, &img.CreatedAt, &img.UpdatedAt)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return nil, ErrNotFound
	case err != nil:
		return nil, err
	}

	return img, nil
}

func (s *Store) List() ([]*Image, error) {
	imgs := []*Image{}

	query := "SELECT name,mime,size,created_at,updated_at FROM images ORDER BY updated_at DESC"
	rows, err := s.db.Query(query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		img := &Image{Data: nil}

		err := rows.Scan(&img.Name, &img.MIME, &img.Size, &img.CreatedAt, &img.UpdatedAt)
		if err != nil {
			return nil, err
		}

		imgs = append(imgs, img)
	}

	err = rows.Err()
	if err != nil {
		return nil, err
	}

	return imgs, nil
}

func (s *Store) Replace(name string, mime string, data []byte) error {
	query := "UPDATE images SET mime = ?,size = ?,data = ?,updated_at = ? WHERE name = ?"
	res, err := s.db.Exec(query, mime, len(data), data, db.NowUTC(), name)
	if err != nil {
		return err
	}

	n, err := res.RowsAffected()
	switch {
	case err != nil:
		return err
	case n == 0:
		return ErrNotFound
	}

	return nil
}

func (s *Store) Delete(name string) error {
	query := "DELETE FROM images WHERE name = ? "
	res, err := s.db.Exec(query, name)
	if err != nil {
		return err
	}

	n, err := res.RowsAffected()
	switch {
	case err != nil:
		return err
	case n == 0:
		return ErrNotFound
	}

	return nil
}
