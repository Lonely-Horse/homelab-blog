package images

import (
	"errors"
	"regexp"
	"time"
)

var (
	ErrNotFound        = errors.New("images: not found")
	ErrDuplicate       = errors.New("images: duplicate name")
	ErrInvalidName     = errors.New("images: invaild name")
	ErrTooLarge        = errors.New("images: too larage")
	ErrUnsupportedType = errors.New("images: unsupported type")
)

type Image struct {
	Name      string
	MIME      string
	Size      int64
	Data      []byte
	CreatedAt time.Time
	UpdatedAt time.Time
}

var validatePattern = regexp.MustCompile("^[a-z0-9][a-z0-9._-]{0,63}$")

func ValidateName(name string) error {
	if !validatePattern.MatchString(name) {
		return ErrInvalidName
	}

	return nil
}
